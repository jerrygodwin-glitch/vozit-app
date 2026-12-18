import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as Location from 'expo-location';
import * as MediaLibrary from 'expo-media-library';
import * as ImagePicker from 'expo-image-picker';
import { File, Directory, Paths } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RecordStackParamList } from '../navigation/RecordStack';
import { theme } from '../theme';
import { telemetryService } from '../services/TelemetryService';
import type { TelemetryPackage } from '../services/TelemetryService';

type Props = NativeStackScreenProps<RecordStackParamList, 'Record'>;

const MAX_DURATION_SECONDS = 90;
const MIN_DURATION_SECONDS = 61;
const YELLOW_AT_SECONDS = 60;
const RED_AT_SECONDS = 80;

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function PermissionGate({ message, onOpenSettings }: { message: string; onOpenSettings: () => void }) {
  return (
    <View style={styles.permissionGate}>
      <Ionicons name="videocam-off-outline" size={40} color={theme.colors.white} />
      <Text style={styles.permissionText}>{message}</Text>
      <Pressable style={styles.permissionButton} onPress={onOpenSettings}>
        <Text style={styles.permissionButtonText}>Open Settings</Text>
      </Pressable>
    </View>
  );
}

export default function RecordScreen({ navigation, route }: Props) {
  const assignmentContext = route.params;
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const [locationStatus, setLocationStatus] = useState<Location.PermissionStatus | null>(null);

  const [facing, setFacing] = useState<'front' | 'back'>('back');
  const [flash, setFlash] = useState<'off' | 'on'>('off');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [gpsLocked, setGpsLocked] = useState(false);
  const [recentThumbUri, setRecentThumbUri] = useState<string | null>(null);

  const cameraRef = useRef<CameraView | null>(null);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const gpsPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (cameraPermission && !cameraPermission.granted && cameraPermission.canAskAgain) requestCameraPermission();
  }, [cameraPermission, requestCameraPermission]);

  useEffect(() => {
    if (micPermission && !micPermission.granted && micPermission.canAskAgain) requestMicPermission();
  }, [micPermission, requestMicPermission]);

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setLocationStatus(status);
    })();
  }, []);

  // Polls for an initial GPS fix just to drive the "GPS Locked" indicator
  // before recording starts -- the real per-second capture during recording
  // is handled by TelemetryService once recording begins.
  useEffect(() => {
    if (locationStatus !== Location.PermissionStatus.GRANTED) return;
    let cancelled = false;
    gpsPollRef.current = setInterval(async () => {
      try {
        const pos = await Location.getLastKnownPositionAsync();
        if (!cancelled && pos) setGpsLocked(true);
      } catch {
        // keep polling
      }
    }, 1000);
    return () => {
      cancelled = true;
      if (gpsPollRef.current) clearInterval(gpsPollRef.current);
    };
  }, [locationStatus]);

  useEffect(() => {
    (async () => {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') return;
      try {
        const assets = await new MediaLibrary.Query()
          .eq(MediaLibrary.AssetField.MEDIA_TYPE, MediaLibrary.MediaType.IMAGE)
          .orderBy({ key: MediaLibrary.AssetField.CREATION_TIME, ascending: false })
          .limit(1)
          .exe();
        if (assets[0]) setRecentThumbUri(await assets[0].getUri());
      } catch {
        // Gallery thumbnail is a convenience, not required -- fail silently.
      }
    })();
  }, []);

  // If the app was killed mid-upload last time (backgrounding during a Mux
  // upload can outlive the JS runtime on Android, and even iOS's background
  // session doesn't survive a full relaunch), the video/telemetry files this
  // screen already saves to disk are still sitting in pending-reports/ with
  // nothing pointing back at them. This is the one place that can notice,
  // since Upload is only ever reached via a navigation param that's gone
  // once the app restarts.
  useEffect(() => {
    (async () => {
      try {
        const reportsDir = new Directory(Paths.document, 'pending-reports');
        if (!reportsDir.exists) return;
        const videoFile = reportsDir.list().find((e): e is File => e instanceof File && e.name.endsWith('.mp4'));
        if (!videoFile) return;

        const id = videoFile.name.replace(/\.mp4$/, '');
        const telemetryFile = new File(reportsDir, `${id}-telemetry.json`);
        if (!telemetryFile.exists) return;
        const telemetryPackage: TelemetryPackage = JSON.parse(telemetryFile.textSync());

        const draftFile = new File(reportsDir, `${id}-draft.json`);
        let durationSeconds = telemetryPackage.readings.length || MIN_DURATION_SECONDS;
        if (draftFile.exists) {
          try {
            const draft = JSON.parse(draftFile.textSync());
            if (typeof draft.durationSeconds === 'number') durationSeconds = draft.durationSeconds;
          } catch {}
        }

        Alert.alert(
          'Unfinished report',
          'You have a report that was never submitted. Resume it, or discard it and start over?',
          [
            {
              text: 'Discard',
              style: 'destructive',
              onPress: () => {
                try {
                  videoFile.delete();
                  telemetryFile.delete();
                  if (draftFile.exists) draftFile.delete();
                } catch {}
              },
            },
            {
              text: 'Resume',
              onPress: () =>
                navigation.navigate('Upload', {
                  videoUri: videoFile.uri,
                  telemetryUri: telemetryFile.uri,
                  telemetryPackage,
                  durationSeconds,
                }),
            },
          ]
        );
      } catch {
        // Best-effort recovery only -- never block the camera screen over it.
      }
    })();
  }, [navigation]);

  const stopElapsedTimer = useCallback(() => {
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = null;
  }, []);

  const saveReportFiles = useCallback(async (videoUri: string, telemetry: TelemetryPackage) => {
    const reportsDir = new Directory(Paths.document, 'pending-reports');
    if (!reportsDir.exists) reportsDir.create({ intermediates: true });

    const reportId = `${Date.now()}`;
    const savedVideo = new File(reportsDir, `${reportId}.mp4`);
    new File(videoUri).copy(savedVideo);

    const telemetryFile = new File(reportsDir, `${reportId}-telemetry.json`);
    telemetryFile.write(JSON.stringify(telemetry));

    return { videoUri: savedVideo.uri, telemetryUri: telemetryFile.uri };
  }, []);

  const finishRecording = useCallback(
    async (videoUri: string | null, durationSeconds: number) => {
      const telemetry = await telemetryService.stop();

      if (!videoUri) return;

      if (durationSeconds < MIN_DURATION_SECONDS) {
        Alert.alert('Too short', 'Video must be at least 61 seconds. Please record again.');
        return;
      }

      try {
        const saved = await saveReportFiles(videoUri, telemetry);
        navigation.navigate('Upload', { ...saved, telemetryPackage: telemetry, durationSeconds, ...assignmentContext });
      } catch {
        Alert.alert('Save failed', 'Could not save your recording. Please try again.');
      }
    },
    [navigation, saveReportFiles, assignmentContext]
  );

  const startRecording = useCallback(async () => {
    if (!cameraRef.current || recording) return;
    setElapsed(0);
    setRecording(true);

    await telemetryService.start({ cameraFacing: facing, resolution: '1920x1080' });

    elapsedTimerRef.current = setInterval(() => {
      setElapsed((prev) => prev + 1);
    }, 1000);

    try {
      const video = await cameraRef.current.recordAsync({
        maxDuration: MAX_DURATION_SECONDS,
        ...(Platform.OS === 'ios' ? { codec: 'avc1' as const } : {}),
      });
      stopElapsedTimer();
      setRecording(false);
      setElapsed((finalElapsed) => {
        finishRecording(video?.uri ?? null, Math.min(finalElapsed, MAX_DURATION_SECONDS));
        return finalElapsed;
      });
    } catch {
      stopElapsedTimer();
      setRecording(false);
      await telemetryService.stop();
    }
  }, [recording, facing, stopElapsedTimer, finishRecording]);

  const stopRecording = useCallback(() => {
    cameraRef.current?.stopRecording();
  }, []);

  const pickExistingVideo = useCallback(async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') return;

    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] });
    if (result.canceled || !result.assets[0]) return;

    const asset = result.assets[0];
    const durationSeconds = (asset.duration ?? 0) / 1000;
    if (durationSeconds < MIN_DURATION_SECONDS || durationSeconds > MAX_DURATION_SECONDS) {
      Alert.alert('Wrong length', `Reports must be 61-90 seconds long. That video is ${Math.round(durationSeconds)}s.`);
      return;
    }

    // A picked video has no live telemetry -- it wasn't captured through the
    // app's own sensors in real time, so there's nothing to attach.
    // capture_source: 'gallery_import' makes that explicit rather than
    // inferred from the empty readings array -- see TELEMETRY_SCHEMA.md.
    const emptyTelemetry: TelemetryPackage = {
      capture_source: 'gallery_import',
      readings: [],
      metadata: {
        device_model: null,
        os_version: null,
        camera_facing: facing,
        resolution: '1920x1080',
        recording_start_utc: null as unknown as string,
        recording_end_utc: null,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        locale: null,
        network_type: null,
      },
    };
    try {
      const saved = await saveReportFiles(asset.uri, emptyTelemetry);
      navigation.navigate('Upload', { ...saved, telemetryPackage: emptyTelemetry, durationSeconds, ...assignmentContext });
    } catch {
      Alert.alert('Save failed', 'Could not use that video. Please try again.');
    }
  }, [facing, saveReportFiles, navigation, assignmentContext]);

  const timerColor =
    elapsed >= RED_AT_SECONDS ? '#ff4444' : elapsed >= YELLOW_AT_SECONDS ? '#ffcc00' : theme.colors.white;

  if (!cameraPermission || !micPermission || locationStatus === null) {
    return <View style={styles.container} />;
  }

  if (!cameraPermission.granted || !micPermission.granted) {
    return (
      <View style={styles.container}>
        <PermissionGate
          message="VozIt! needs your camera and microphone to record eyewitness video reports."
          onOpenSettings={() => Linking.openSettings()}
        />
      </View>
    );
  }

  if (locationStatus !== Location.PermissionStatus.GRANTED) {
    return (
      <View style={styles.container}>
        <PermissionGate
          message="VozIt! records your location with each report so viewers and newsrooms can verify where it happened."
          onOpenSettings={() => Linking.openSettings()}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing={facing}
        flash={flash}
        mode="video"
        videoQuality="1080p"
      />

      <View style={styles.topBar}>
        <Pressable
          onPress={() => {
            if (recording) stopRecording();
            else navigation.getParent()?.navigate('Home' as never);
          }}
        >
          <Ionicons name="close" size={28} color={theme.colors.white} />
        </Pressable>
        <View style={styles.topRightIcons}>
          <Pressable onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} disabled={recording}>
            <Ionicons name="camera-reverse" size={26} color={theme.colors.white} />
          </Pressable>
          <Pressable onPress={() => setFlash((f) => (f === 'off' ? 'on' : 'off'))}>
            <Ionicons name={flash === 'on' ? 'flash' : 'flash-off'} size={24} color={theme.colors.white} />
          </Pressable>
        </View>
      </View>

      {assignmentContext && (
        <View pointerEvents="none" style={styles.assignmentBanner}>
          <Ionicons name="clipboard" size={13} color={theme.colors.white} />
          <Text style={styles.assignmentBannerText} numberOfLines={1}>
            Recording for: {assignmentContext.assignmentTitle}
          </Text>
        </View>
      )}

      <View pointerEvents="none" style={styles.crosshairWrap}>
        <View style={styles.crosshair} />
      </View>

      <View pointerEvents="none" style={styles.timerWrap}>
        <Text style={[styles.timer, { color: timerColor }]}>{formatTimer(elapsed)}</Text>
        <Text style={styles.maxLabel}>MAX 1:30</Text>
      </View>

      <View style={styles.statusRow}>
        <View style={styles.statusPill}>
          <View style={[styles.statusDot, { backgroundColor: gpsLocked ? theme.colors.success : '#ffcc00' }]} />
          <Text style={styles.statusText}>{gpsLocked ? 'GPS Locked' : 'Acquiring GPS…'}</Text>
        </View>
        <View style={styles.statusPill}>
          <Text style={styles.statusText}>1080p</Text>
        </View>
      </View>

      <View style={styles.controlsRow}>
        <Pressable style={styles.galleryThumb} onPress={pickExistingVideo} disabled={recording}>
          {recentThumbUri ? (
            <Image source={{ uri: recentThumbUri }} style={styles.galleryThumbImageWrap} />
          ) : (
            <Ionicons name="images" size={20} color={theme.colors.white} />
          )}
        </Pressable>

        <Pressable style={styles.recordOuterRing} onPress={recording ? stopRecording : startRecording}>
          {recording ? <View style={styles.stopSquare} /> : <View style={styles.recordInnerCircle} />}
        </Pressable>

        <Pressable
          style={styles.flipButton}
          onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
          disabled={recording}
        >
          <Ionicons name="camera-reverse-outline" size={22} color={theme.colors.white} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#000', flex: 1 },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 56,
  },
  topRightIcons: { flexDirection: 'row', gap: 20 },
  assignmentBanner: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: 'rgba(254,61,7,0.85)',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 6,
    marginTop: 10,
    maxWidth: '85%',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  assignmentBannerText: { color: theme.colors.white, flexShrink: 1, fontFamily: theme.fonts.bodySemiBold, fontSize: 12 },
  crosshairWrap: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  crosshair: { borderColor: 'rgba(255,255,255,0.5)', borderRadius: 4, borderWidth: 1, height: 160, width: 160 },
  timerWrap: { alignItems: 'center', marginTop: 12 },
  timer: { fontFamily: theme.fonts.heading, fontSize: 34 },
  maxLabel: { color: 'rgba(255,255,255,0.6)', fontFamily: theme.fonts.bodyMedium, fontSize: 11, marginTop: 2 },
  statusRow: { flexDirection: 'row', gap: 10, justifyContent: 'center', marginTop: 18 },
  statusPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  statusDot: { borderRadius: 4, height: 8, width: 8 },
  statusText: { color: theme.colors.white, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },
  controlsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 40,
    paddingHorizontal: 36,
    paddingTop: 24,
    position: 'absolute',
    bottom: 0,
    width: '100%',
  },
  galleryThumb: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderColor: 'rgba(255,255,255,0.4)',
    borderRadius: 10,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 44,
  },
  galleryThumbImageWrap: { height: '100%', width: '100%' },
  recordOuterRing: {
    alignItems: 'center',
    borderColor: theme.colors.white,
    borderRadius: 32,
    borderWidth: 4,
    height: 64,
    justifyContent: 'center',
    width: 64,
  },
  recordInnerCircle: { backgroundColor: theme.colors.orange, borderRadius: 24, height: 48, width: 48 },
  stopSquare: { backgroundColor: '#ff3b30', borderRadius: 4, height: 26, width: 26 },
  flipButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 22,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  permissionGate: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 36 },
  permissionText: {
    color: theme.colors.white,
    fontFamily: theme.fonts.body,
    fontSize: 14,
    marginTop: 14,
    textAlign: 'center',
  },
  permissionButton: {
    backgroundColor: theme.colors.orange,
    borderRadius: 12,
    marginTop: 20,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  permissionButtonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 14 },
});
