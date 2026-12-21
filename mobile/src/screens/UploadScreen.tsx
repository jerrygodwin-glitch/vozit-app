import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import * as Localization from 'expo-localization';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RecordStackParamList } from '../navigation/RecordStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { authedFetch } from '../lib/api';
import { packageAndUpload } from '../services/TelemetryPipeline';

type Props = NativeStackScreenProps<RecordStackParamList, 'Upload'>;

type Step = 'form' | 'consent' | 'submitting' | 'done';

const LANGUAGES: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'ar', label: 'Arabic' },
  { code: 'fr', label: 'French' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'sw', label: 'Swahili' },
];

const AGREEMENT_LINES = [
  'I personally captured this footage at the time and place indicated',
  'This footage is genuine, unaltered, and not AI-generated',
  'I grant VozIt a license to host, distribute, watermark, and sublicense this content',
  'I understand I will earn revenue at my current tier rate',
];

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export default function UploadScreen({ route, navigation }: Props) {
  const { videoUri, telemetryUri, telemetryPackage, durationSeconds } = route.params;
  // Assignment context normally comes straight from nav params, but a resume
  // after the app was killed only has what's on disk -- the draft-restore
  // effect below can repopulate this from the saved draft file instead.
  const [assignmentCtx, setAssignmentCtx] = useState(() =>
    route.params.assignmentId
      ? {
          id: route.params.assignmentId,
          title: route.params.assignmentTitle ?? '',
          feePerReport: route.params.assignmentFeePerReport ?? 0,
          funded: !!route.params.assignmentFunded,
        }
      : null
  );
  const isLive = telemetryPackage.capture_source === 'live_camera';
  const reportId = useMemo(() => videoUri.split('/').pop()?.replace(/\.mp4$/, '') ?? `${Date.now()}`, [videoUri]);

  const [step, setStep] = useState<Step>('form');
  const [thumbUri, setThumbUri] = useState<string | null>(null);
  const [fileSizeBytes, setFileSizeBytes] = useState<number | null>(null);

  const [headline, setHeadline] = useState('');
  const [what, setWhat] = useState('');
  const [whereText, setWhereText] = useState('');
  const [whereEditing, setWhereEditing] = useState(false);
  const [locationLat, setLocationLat] = useState<number | null>(null);
  const [locationLng, setLocationLng] = useState<number | null>(null);
  const [whenHappened, setWhenHappened] = useState(telemetryPackage.metadata.recording_start_utc || new Date().toISOString());
  const [whenEditing, setWhenEditing] = useState(false);
  const [whenDraftText, setWhenDraftText] = useState('');
  const [who, setWho] = useState('');
  const [why, setWhy] = useState('');
  const [language, setLanguage] = useState('en');
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);

  const [witnessedFirsthand, setWitnessedFirsthand] = useState(isLive);
  const [telemetryConsent, setTelemetryConsent] = useState(false);
  const [advertisingConsent, setAdvertisingConsent] = useState(false);

  const [needsAgreement, setNeedsAgreement] = useState(false);
  const [showAgreementModal, setShowAgreementModal] = useState(false);
  const [acceptingAgreement, setAcceptingAgreement] = useState(false);

  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const pendingReportsDir = useCallback(() => new Directory(Paths.document, 'pending-reports'), []);

  // Thumbnail + file size for the preview bar.
  useEffect(() => {
    VideoThumbnails.getThumbnailAsync(videoUri, { time: 0 })
      .then((t) => setThumbUri(t.uri))
      .catch(() => {});
    try {
      setFileSizeBytes(new File(videoUri).info().size ?? null);
    } catch {
      setFileSizeBytes(null);
    }
  }, [videoUri]);

  // Default the language picker to the device's language if it's one we support.
  useEffect(() => {
    const deviceCode = Localization.getLocales()[0]?.languageCode;
    if (deviceCode && LANGUAGES.some((l) => l.code === deviceCode)) setLanguage(deviceCode);
  }, []);

  // Restore a draft left behind by an interrupted previous attempt at this
  // same report (RecordScreen's resume prompt gets us back here with the
  // same reportId; this is what actually refills the form fields).
  useEffect(() => {
    try {
      const draftFile = new File(pendingReportsDir(), `${reportId}-draft.json`);
      if (!draftFile.exists) return;
      const draft = JSON.parse(draftFile.textSync());
      if (draft.headline) setHeadline(draft.headline);
      if (draft.what) setWhat(draft.what);
      if (draft.whereText) setWhereText(draft.whereText);
      if (draft.locationLat != null) setLocationLat(draft.locationLat);
      if (draft.locationLng != null) setLocationLng(draft.locationLng);
      if (draft.whenHappened) setWhenHappened(draft.whenHappened);
      if (draft.who) setWho(draft.who);
      if (draft.why) setWhy(draft.why);
      if (draft.language) setLanguage(draft.language);
      if (typeof draft.witnessedFirsthand === 'boolean') setWitnessedFirsthand(draft.witnessedFirsthand);
      if (typeof draft.telemetryConsent === 'boolean') setTelemetryConsent(draft.telemetryConsent);
      if (typeof draft.advertisingConsent === 'boolean') setAdvertisingConsent(draft.advertisingConsent);
      if (draft.assignmentId) {
        setAssignmentCtx((prev) =>
          prev ?? { id: draft.assignmentId, title: draft.assignmentTitle ?? '', feePerReport: draft.assignmentFeePerReport ?? 0, funded: !!draft.assignmentFunded }
        );
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  // Auto-fill "Where" from the GPS fix recorded with the clip itself (not the
  // phone's current location, which could be somewhere else entirely by the
  // time this form is filled out) -- only when nothing's already there, so it
  // never overwrites a restored draft or a manual edit.
  useEffect(() => {
    if (!isLive) return;
    const fix = telemetryPackage.readings.find((r) => r.gps.position.value != null)?.gps.position.value;
    if (!fix) return;
    setLocationLat((prev) => prev ?? fix.latitude);
    setLocationLng((prev) => prev ?? fix.longitude);
    Location.reverseGeocodeAsync({ latitude: fix.latitude, longitude: fix.longitude })
      .then((places) => {
        const place = places[0];
        if (!place) return;
        const label = [place.street, place.city, place.region].filter(Boolean).join(', ');
        if (label) setWhereText((prev) => prev || label);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive]);

  // Check once whether this reporter still needs to accept the one-time
  // Contributor Agreement -- same gate the website shows on a first-ever
  // submission (src/app/upload/page.tsx), not a per-report toggle.
  useEffect(() => {
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from('users').select('contributor_agreement_accepted_at').eq('id', user.id).single();
      setNeedsAgreement(!data?.contributor_agreement_accepted_at);
    })();
  }, []);

  const persistDraft = useCallback(() => {
    try {
      const dir = pendingReportsDir();
      if (!dir.exists) dir.create({ intermediates: true });
      const draftFile = new File(dir, `${reportId}-draft.json`);
      draftFile.write(
        JSON.stringify({
          headline,
          what,
          whereText,
          locationLat,
          locationLng,
          whenHappened,
          who,
          why,
          language,
          witnessedFirsthand,
          telemetryConsent,
          advertisingConsent,
          durationSeconds,
          assignmentId: assignmentCtx?.id,
          assignmentTitle: assignmentCtx?.title,
          assignmentFeePerReport: assignmentCtx?.feePerReport,
          assignmentFunded: assignmentCtx?.funded,
        })
      );
    } catch {}
  }, [pendingReportsDir, reportId, headline, what, whereText, locationLat, locationLng, whenHappened, who, why, language, witnessedFirsthand, telemetryConsent, advertisingConsent, durationSeconds, assignmentCtx]);

  const cleanupLocalFiles = useCallback(() => {
    try {
      new File(videoUri).delete();
      new File(telemetryUri).delete();
      const draftFile = new File(pendingReportsDir(), `${reportId}-draft.json`);
      if (draftFile.exists) draftFile.delete();
    } catch {}
  }, [videoUri, telemetryUri, pendingReportsDir, reportId]);

  const headlineValid = headline.trim().length >= 5;
  const whatValid = what.trim().length >= 20;
  const whyValid = why.trim().length >= 20;
  const whereValid = whereText.trim().length > 0;
  const step1Valid = headlineValid && whatValid && whyValid && whereValid;

  function commitWhenEdit() {
    const parsed = new Date(whenDraftText);
    if (!isNaN(parsed.getTime())) setWhenHappened(parsed.toISOString());
    setWhenEditing(false);
  }

  function goToConsent() {
    persistDraft();
    setStep('consent');
  }

  function handleBack() {
    if (step === 'submitting' || step === 'done') return;
    if (step === 'consent') {
      setStep('form');
      return;
    }
    Alert.alert('Discard report?', 'Your recording and answers will be deleted.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          cleanupLocalFiles();
          navigation.goBack();
        },
      },
    ]);
  }

  async function acceptAgreementAndSubmit() {
    setAcceptingAgreement(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) await supabase.from('users').update({ contributor_agreement_accepted_at: new Date().toISOString() }).eq('id', user.id);
      setNeedsAgreement(false);
    } catch {}
    setAcceptingAgreement(false);
    setShowAgreementModal(false);
    doSubmit();
  }

  function startSubmit() {
    if (!witnessedFirsthand) {
      Alert.alert('Firsthand footage only', 'VozIt only accepts firsthand footage. Please confirm you witnessed this yourself.');
      return;
    }
    if (needsAgreement) {
      setShowAgreementModal(true);
      return;
    }
    doSubmit();
  }

  async function doSubmit() {
    persistDraft();
    setSubmitError(null);
    setStep('submitting');
    setUploadProgress(0);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('You need to be signed in to submit a report.');

      const upRes = await authedFetch('/api/reports/upload-url', { method: 'POST' });
      const upData = await upRes.json();
      if (!upRes.ok || !upData.uploadUrl) throw new Error(upData.error || 'Could not start the video upload. Please try again.');

      const videoFile = new File(videoUri);
      let contentHash: string | undefined;
      try {
        contentHash = await videoFile.digest('SHA-256');
      } catch {}

      const uploadResult = await videoFile
        .createUploadTask(upData.uploadUrl, {
          httpMethod: 'PUT',
          uploadType: UploadType.BINARY_CONTENT,
          mimeType: 'video/mp4',
          sessionType: 'background',
          onProgress: ({ bytesSent, totalBytes }) => setUploadProgress(totalBytes ? bytesSent / totalBytes : 0),
        })
        .uploadAsync();
      if (uploadResult.status >= 300) throw new Error('Video upload failed. Please try again.');

      const reportRes = await authedFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          title: headline.trim(),
          who: who.trim(),
          what: what.trim(),
          where_text: whereText.trim(),
          when_happened: whenHappened,
          why: why.trim(),
          location_lat: locationLat,
          location_lng: locationLng,
          mux_upload_id: upData.uploadId,
          content_hash: contentHash,
          assignment_id: assignmentCtx?.id,
          timezone: telemetryPackage.metadata.timezone,
          original_language: language,
          witnessed_firsthand: witnessedFirsthand,
          submission_channel: 'app',
          metadata_quality: isLive ? 'full' : 'partial',
        }),
      });
      const reportData = await reportRes.json();
      if (!reportRes.ok) throw new Error(reportData.error || 'Could not publish your report. Please try again.');
      const report = reportData.report;

      if ((telemetryConsent || advertisingConsent) && isLive) {
        try {
          const consentTimestamp = new Date().toISOString();
          await packageAndUpload(telemetryPackage, report.id, user.id, consentTimestamp);
          await supabase.from('telemetry_consent').insert({
            report_id: report.id,
            user_id: user.id,
            consent_timestamp: consentTimestamp,
            general_consent: telemetryConsent,
            advertising_consent: advertisingConsent,
          });
        } catch {
          // The report itself already published successfully -- a failed
          // telemetry upload shouldn't take that down with it.
        }
      }

      cleanupLocalFiles();
      setStep('done');
    } catch (e: any) {
      setSubmitError(e?.message || 'Something went wrong. Please try again.');
    }
  }

  function goHome() {
    navigation.popToTop();
    navigation.getParent()?.navigate('Home' as never);
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <Pressable onPress={handleBack} style={styles.backButton} hitSlop={10}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Submit Report</Text>
        <Text style={styles.headerStep}>{step === 'consent' ? 'Step 2 of 2' : 'Step 1 of 2'}</Text>
      </View>

      {step !== 'done' && (
        <View style={styles.previewBar}>
          {thumbUri ? (
            <Image source={{ uri: thumbUri }} style={styles.previewThumb} />
          ) : (
            <View style={[styles.previewThumb, styles.previewThumbPlaceholder]} />
          )}
          <View style={styles.previewInfo}>
            <Text style={styles.previewName} numberOfLines={1}>
              {reportId}.mp4
            </Text>
            <Text style={styles.previewMeta}>
              {formatDuration(durationSeconds)} · {fileSizeBytes != null ? formatBytes(fileSizeBytes) : '…'} · 1080p
            </Text>
          </View>
          {durationSeconds >= 61 && durationSeconds <= 90 && <Ionicons name="checkmark-circle" size={20} color={theme.colors.success} />}
        </View>
      )}

      {step === 'form' && (
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          {!!assignmentCtx && (
            <View style={styles.assignmentChip}>
              <Ionicons name="clipboard" size={13} color={theme.colors.orange} />
              <Text style={styles.assignmentChipText} numberOfLines={1}>
                For assignment: {assignmentCtx.title}
                {assignmentCtx.funded ? ` · $${Number(assignmentCtx.feePerReport).toFixed(0)} if accepted` : ' · unfunded coverage request'}
              </Text>
            </View>
          )}
          <Text style={styles.label}>Headline</Text>
          <TextInput
            style={styles.input}
            value={headline}
            onChangeText={setHeadline}
            placeholder="What are you witnessing? (e.g. 'Shelling in Saltivka district')"
            placeholderTextColor={theme.colors.gray}
          />

          <Text style={styles.sectionHeading}>The 5 W's — Describe what you witnessed</Text>

          <Text style={styles.label}>What happened?</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={what}
            onChangeText={setWhat}
            placeholder="Describe what you saw happen, in your own words"
            placeholderTextColor={theme.colors.gray}
            multiline
          />
          <Text style={styles.hint}>{what.trim().length}/20 characters minimum</Text>

          <Text style={styles.label}>Where?</Text>
          {whereEditing || !whereText ? (
            <TextInput
              style={styles.input}
              value={whereText}
              onChangeText={setWhereText}
              onBlur={() => setWhereEditing(false)}
              placeholder="Where did this happen?"
              placeholderTextColor={theme.colors.gray}
            />
          ) : (
            <View style={styles.readonlyRow}>
              <Text style={styles.readonlyText} numberOfLines={2}>
                {whereText}
              </Text>
              <Pressable onPress={() => setWhereEditing(true)}>
                <Text style={styles.editLink}>Edit</Text>
              </Pressable>
            </View>
          )}

          <Text style={styles.label}>When?</Text>
          {whenEditing ? (
            <TextInput
              style={styles.input}
              value={whenDraftText}
              onChangeText={setWhenDraftText}
              onBlur={commitWhenEdit}
              placeholder="e.g. Dec 18, 2026 3:45 PM"
              placeholderTextColor={theme.colors.gray}
              autoFocus
            />
          ) : (
            <Pressable
              style={styles.readonlyRow}
              onPress={() => {
                setWhenDraftText(formatWhen(whenHappened));
                setWhenEditing(true);
              }}
            >
              <Text style={styles.readonlyText}>{formatWhen(whenHappened)}</Text>
              <Text style={styles.editLink}>Tap to adjust</Text>
            </Pressable>
          )}

          <Text style={styles.label}>Who was involved? (optional)</Text>
          <TextInput
            style={styles.input}
            value={who}
            onChangeText={setWho}
            placeholder="Names, titles, or descriptions of people involved"
            placeholderTextColor={theme.colors.gray}
          />

          <Text style={styles.label}>Why is this newsworthy?</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={why}
            onChangeText={setWhy}
            placeholder="Why should people see this?"
            placeholderTextColor={theme.colors.gray}
            multiline
          />
          <Text style={styles.hint}>{why.trim().length}/20 characters minimum</Text>

          <Text style={styles.label}>Report language</Text>
          <Pressable style={styles.input} onPress={() => setLanguageMenuOpen(true)}>
            <Text style={styles.selectText}>{LANGUAGES.find((l) => l.code === language)?.label ?? 'English'}</Text>
          </Pressable>

          <Pressable style={[styles.button, !step1Valid && styles.buttonDisabled]} onPress={goToConsent} disabled={!step1Valid}>
            <Text style={styles.buttonText}>Continue</Text>
          </Pressable>
        </ScrollView>
      )}

      {step === 'consent' && (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.consentRow}>
            <View style={styles.consentText}>
              <Text style={styles.consentLabel}>I witnessed this firsthand</Text>
              <Text style={styles.consentDescription}>VozIt only accepts firsthand footage.</Text>
            </View>
            <Switch
              value={witnessedFirsthand}
              onValueChange={setWitnessedFirsthand}
              trackColor={{ true: theme.colors.orange }}
            />
          </View>

          <View style={styles.consentRow}>
            <View style={styles.consentText}>
              <Text style={styles.consentLabel}>Allow sensor data use (AI, weather, research)</Text>
              <Text style={styles.consentDescription}>
                {isLive
                  ? 'Allow anonymized sensor telemetry from this report to be included in AI training, weather research, robotics, and academic data licensing. Your identity is never shared.'
                  : "Not available -- this video wasn't recorded live through the app, so there's no sensor data to share."}
              </Text>
            </View>
            <Switch
              value={isLive && telemetryConsent}
              onValueChange={setTelemetryConsent}
              disabled={!isLive}
              trackColor={{ true: theme.colors.orange }}
            />
          </View>

          <View style={styles.consentRow}>
            <View style={styles.consentText}>
              <Text style={styles.consentLabel}>Allow anonymized location insights (advertising, retail, real estate)</Text>
              <Text style={styles.consentDescription}>
                {isLive
                  ? 'A separate, independent choice -- allow your anonymized, coarsened location data to be included in advertising, retail, real estate, and tourism data products. You can turn this on without the option above, or leave it off entirely.'
                  : "Not available -- this video wasn't recorded live through the app, so there's no sensor data to share."}
              </Text>
            </View>
            <Switch
              value={isLive && advertisingConsent}
              onValueChange={setAdvertisingConsent}
              disabled={!isLive}
              trackColor={{ true: theme.colors.orange }}
            />
          </View>

          {!!submitError && <Text style={styles.error}>{submitError}</Text>}

          <Pressable style={styles.button} onPress={startSubmit}>
            <Ionicons name="flash" size={16} color={theme.colors.white} style={{ marginRight: 6 }} />
            <Text style={styles.buttonText}>Submit for Verification</Text>
          </Pressable>
        </ScrollView>
      )}

      {step === 'submitting' && (
        <View style={styles.centerWrap}>
          {submitError ? (
            <>
              <Ionicons name="alert-circle-outline" size={48} color="#d23b2e" />
              <Text style={styles.error}>{submitError}</Text>
              <Pressable style={styles.button} onPress={doSubmit}>
                <Text style={styles.buttonText}>Retry</Text>
              </Pressable>
              <Pressable onPress={() => setStep('consent')}>
                <Text style={styles.editLink}>Go back</Text>
              </Pressable>
            </>
          ) : (
            <>
              <ActivityIndicator size="large" color={theme.colors.orange} />
              <Text style={styles.progressLabel}>Uploading your report… {Math.round(uploadProgress * 100)}%</Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.round(uploadProgress * 100)}%` }]} />
              </View>
            </>
          )}
        </View>
      )}

      {step === 'done' && (
        <View style={styles.centerWrap}>
          <Ionicons name="checkmark-circle" size={72} color={theme.colors.success} />
          <Text style={styles.doneTitle}>Report Submitted!</Text>
          <Text style={styles.doneBody}>Report submitted — your video is processing.</Text>
          <Pressable style={styles.button} onPress={goHome}>
            <Text style={styles.buttonText}>View My Reports</Text>
          </Pressable>
        </View>
      )}

      <Modal visible={languageMenuOpen} transparent animationType="fade" onRequestClose={() => setLanguageMenuOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setLanguageMenuOpen(false)}>
          <View style={styles.modalCard}>
            {LANGUAGES.map((l) => (
              <Pressable
                key={l.code}
                style={styles.modalRow}
                onPress={() => {
                  setLanguage(l.code);
                  setLanguageMenuOpen(false);
                }}
              >
                <Text style={[styles.modalRowText, l.code === language && styles.modalRowTextActive]}>{l.label}</Text>
                {l.code === language && <Ionicons name="checkmark" size={16} color={theme.colors.orange} />}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      <Modal visible={showAgreementModal} transparent animationType="fade" onRequestClose={() => setShowAgreementModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.agreementTitle}>Before you submit your first report, please confirm:</Text>
            {AGREEMENT_LINES.map((line) => (
              <View key={line} style={styles.agreementBulletRow}>
                <Text style={styles.agreementBullet}>•</Text>
                <Text style={styles.agreementBulletText}>{line}</Text>
              </View>
            ))}
            <View style={styles.modalButtonRow}>
              <Pressable style={styles.modalCancelButton} onPress={() => setShowAgreementModal(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={styles.modalAcceptButton} onPress={acceptAgreementAndSubmit} disabled={acceptingAgreement}>
                <Text style={styles.modalAcceptText}>{acceptingAgreement ? '…' : 'I agree — submit my report'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', paddingHorizontal: 16, paddingTop: 54, paddingBottom: 10 },
  backButton: { marginRight: 10 },
  headerTitle: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.heading, fontSize: 17 },
  headerStep: { color: theme.colors.gray, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },

  previewBar: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 16,
    borderRadius: 12,
    padding: 8,
    borderWidth: 1,
    borderColor: theme.colors.lightBorder,
  },
  previewThumb: { borderRadius: 8, height: 44, width: 44 },
  previewThumbPlaceholder: { backgroundColor: theme.colors.dark },
  previewInfo: { flex: 1 },
  previewName: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  previewMeta: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 2 },

  scrollContent: { padding: 20, paddingBottom: 40 },
  assignmentChip: {
    alignItems: 'center',
    backgroundColor: '#FEF3E6',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 6,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  assignmentChipText: { color: theme.colors.orange, flexShrink: 1, fontFamily: theme.fonts.bodySemiBold, fontSize: 12 },
  sectionHeading: { color: theme.colors.dark, fontFamily: theme.fonts.headingMedium, fontSize: 15, marginTop: 22, marginBottom: 4 },
  label: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13, marginBottom: 6, marginTop: 14 },
  input: {
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 12,
    borderWidth: 1,
    color: theme.colors.dark,
    fontFamily: theme.fonts.body,
    fontSize: 15,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  selectText: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 15 },
  hint: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 4 },
  readonlyRow: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  readonlyText: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.body, fontSize: 14 },
  editLink: { color: theme.colors.blue, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  error: { color: '#d23b2e', fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 14, textAlign: 'center' },

  button: {
    alignItems: 'center',
    backgroundColor: theme.colors.orange,
    borderRadius: 14,
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 26,
    paddingVertical: 15,
    width: '100%',
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 16 },

  consentRow: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    marginTop: 14,
    padding: 16,
  },
  consentText: { flex: 1 },
  consentLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 14 },
  consentDescription: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 4 },

  centerWrap: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 32 },
  progressLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodyMedium, fontSize: 14, marginTop: 16 },
  progressTrack: { backgroundColor: theme.colors.lightBorder, borderRadius: 4, height: 8, marginTop: 10, overflow: 'hidden', width: '100%' },
  progressFill: { backgroundColor: theme.colors.orange, height: '100%' },

  doneTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 22, marginTop: 16 },
  doneBody: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 14, marginTop: 8, textAlign: 'center' },

  modalBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: theme.colors.white, borderRadius: 16, padding: 20, width: '100%' },
  modalRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12 },
  modalRowText: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 15 },
  modalRowTextActive: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold },

  agreementTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 16, marginBottom: 12 },
  agreementBulletRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  agreementBullet: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 13 },
  agreementBulletText: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.body, fontSize: 13, lineHeight: 18 },
  modalButtonRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  modalCancelButton: {
    alignItems: 'center',
    borderColor: theme.colors.lightBorder,
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    paddingVertical: 12,
  },
  modalCancelText: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  modalAcceptButton: {
    alignItems: 'center',
    backgroundColor: theme.colors.success,
    borderRadius: 10,
    flex: 2,
    paddingVertical: 12,
  },
  modalAcceptText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
});
