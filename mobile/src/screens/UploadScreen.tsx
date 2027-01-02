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
import * as Localization from 'expo-localization';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RecordStackParamList } from '../navigation/RecordStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { API_BASE, authedFetch } from '../lib/api';
import { packageAndUpload } from '../services/TelemetryPipeline';

type Props = NativeStackScreenProps<RecordStackParamList, 'Upload'>;

type Step = 'form' | 'consent' | 'submitting' | 'done';

// Fields the AI reader (src/app/api/ai-analyze on the server) suggests
// values for, each with its own confidence and where it came from --
// mirrors the website's never-finished design (src/app/upload/page.tsx)
// plus `headline`, added per Jerry's 2026-12-24 request to give the
// headline the same suggest-and-review treatment as the 5 W's.
type AIField = 'headline' | 'who' | 'what' | 'where_text' | 'when_happened' | 'why';
type AISuggestion = {
  suggested: Record<AIField, string>;
  confidence: Record<AIField, number>;
  sources: Record<AIField, string>;
  summary: string;
  tags: string[];
};
// Mirrors the source strings src/lib/ai-5w-analysis.ts's generate5Ws()
// actually emits (reporter/transcript/ai_inference/ai_analysis/gps/
// device_timestamp/title/none), not a guessed set.
const sourceLabel = (s: string): string =>
  ({ reporter: 'You said this', transcript: 'From audio', gps: 'From GPS', device_timestamp: 'From device', title: 'From title', notes: 'From notes', ai_inference: 'AI suggested', ai_analysis: 'AI analyzed', none: 'Not available' }[s] || s);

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
  const { videoUri, telemetryUri, telemetryPackage, durationSeconds, audioUri } = route.params;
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

  // Reverse-geocoded purely as a *signal* fed to the AI (never auto-filled
  // into the Where field directly -- that was the earlier bug Jerry asked
  // to fix: Where should come from what the reporter/AI says, not a
  // silently-substituted guessed address).
  const [aiSuggestion, setAiSuggestion] = useState<AISuggestion | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState('');
  const [accepted, setAccepted] = useState<Record<AIField, boolean>>({
    headline: false, who: false, what: false, where_text: false, when_happened: false, why: false,
  });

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

  // Capture the GPS fix recorded with the clip itself (not the phone's
  // current location, which could be somewhere else entirely by the time
  // this form is filled out) as the report's location_lat/lng -- same as
  // the website (src/app/upload/page.tsx), which sends the raw coordinates
  // straight through and never turns them into a guessed street address.
  // "Where" stays a free-text field the reporter (or AI) describes
  // separately -- it's never overwritten from this.
  useEffect(() => {
    if (!isLive) return;
    const fix = telemetryPackage.readings.find((r) => r.gps.position.value != null)?.gps.position.value;
    if (!fix) return;
    setLocationLat((prev) => prev ?? fix.latitude);
    setLocationLng((prev) => prev ?? fix.longitude);
    // No client-side reverse geocoding here -- /api/ai-analyze already does
    // its own server-side reverse geocode from the raw `gps` it's sent (see
    // src/lib/ai-5w-analysis.ts's reverseGeocode()), same as the website.
    // Doing it again on-device would just be a second, redundant lookup.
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
      if (audioUri) {
        const audioFile = new File(audioUri);
        if (audioFile.exists) audioFile.delete();
      }
      const draftFile = new File(pendingReportsDir(), `${reportId}-draft.json`);
      if (draftFile.exists) draftFile.delete();
    } catch {}
  }, [videoUri, telemetryUri, audioUri, pendingReportsDir, reportId]);

  // Matches the website (src/app/upload/page.tsx's `disabled={!title.trim()}`)
  // and the server (src/app/api/reports/route.ts only ever checks `!title`)
  // -- the 5W fields are genuinely optional there, filled in by the reporter
  // or left for AI assistance, not hard-gated at a minimum length. Mobile's
  // old 20-char minimums on What/Why were stricter than both, and silently
  // kept Continue disabled with no explanation.
  const headlineValid = headline.trim().length > 0;
  const step1Valid = headlineValid;

  function commitWhenEdit() {
    const parsed = new Date(whenDraftText);
    if (!isNaN(parsed.getTime())) setWhenHappened(parsed.toISOString());
    setWhenEditing(false);
  }

  // Writes one AI-suggested field into its own form state -- the same tap-
  // to-accept action whether it's auto-applied (see requestAiAssist below)
  // or tapped manually from the review chip.
  function applySuggestion(field: AIField, value: string) {
    if (!value) return;
    if (field === 'headline') setHeadline(value);
    else if (field === 'who') setWho(value);
    else if (field === 'what') setWhat(value);
    else if (field === 'where_text') setWhereText(value);
    else if (field === 'why') setWhy(value);
    else if (field === 'when_happened') {
      const parsed = new Date(value);
      if (!isNaN(parsed.getTime())) setWhenHappened(parsed.toISOString());
    }
    setAccepted((a) => ({ ...a, [field]: true }));
  }

  // The AI reader: transcribes the small parallel audio recording (if one
  // exists -- see RecordScreen's audioRecorder), then sends that transcript
  // plus whatever's already typed, GPS, and the device's own reverse-
  // geocoded place-name hint off for analysis. Mirrors the website's never-
  // finished design (src/app/upload/page.tsx's requestAIAnalysis), now
  // backed by real endpoints (src/app/api/ai-transcribe, ai-analyze).
  async function requestAiAssist() {
    setAnalyzing(true);
    setAiError('');
    try {
      let transcript = '';
      if (audioUri) {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session) {
            const audioFile = new File(audioUri);
            const form = new FormData();
            form.append('audio', { uri: audioUri, name: audioFile.name || 'clip.m4a', type: 'audio/m4a' } as any);
            const tr = await fetch(`${API_BASE}/api/ai-transcribe`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${session.access_token}` },
              body: form,
            });
            const td = await tr.json().catch(() => null);
            if (tr.ok && td?.transcript) transcript = td.transcript;
          }
        } catch {
          // Transcription is a nice-to-have on top of the rest of the
          // signals below -- a failure here shouldn't block analysis.
        }
      }

      const res = await authedFetch('/api/ai-analyze', {
        method: 'POST',
        body: JSON.stringify({
          title: headline, notes: '',
          who, what, where_text: whereText, when_happened: whenHappened, why,
          gps: locationLat != null && locationLng != null ? { lat: locationLat, lng: locationLng } : null,
          captured_at: telemetryPackage.metadata.recording_start_utc || new Date().toISOString(),
          timezone: telemetryPackage.metadata.timezone,
          transcript,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setAiError(data?.error || 'Could not get AI suggestions. Please try again.');
        return;
      }
      setAiSuggestion(data.analysis);
      // Auto-accept high-confidence suggestions for fields you haven't
      // already filled in yourself -- same as the website's intent, never
      // overwriting something you already typed.
      const currentValues: Record<AIField, string> = {
        headline, who, what, where_text: whereText, when_happened: whenHappened, why,
      };
      (Object.keys(data.analysis.suggested) as AIField[]).forEach((field) => {
        const suggestedValue = data.analysis.suggested[field];
        const confidence = data.analysis.confidence[field] || 0;
        if (!currentValues[field] && suggestedValue && confidence > 0.5) {
          applySuggestion(field, suggestedValue);
        }
      });
    } catch (e: any) {
      setAiError(e?.message || 'Could not get AI suggestions. Please try again.');
    } finally {
      setAnalyzing(false);
    }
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

  // Renders the tap-to-accept chip under one field, only when the AI has
  // an actual suggestion for it that isn't already what's in the box.
  function renderSuggestionChip(field: AIField, currentValue: string) {
    if (!aiSuggestion) return null;
    const suggestedValue = aiSuggestion.suggested[field];
    if (!suggestedValue || suggestedValue === currentValue) return null;
    const confidence = aiSuggestion.confidence[field] || 0;
    const source = aiSuggestion.sources[field] || 'none';
    const confidenceLabel = confidence >= 0.8 ? 'High' : confidence >= 0.5 ? 'Medium' : 'Low';
    return (
      <Pressable onPress={() => applySuggestion(field, suggestedValue)} style={styles.aiChip}>
        <Text style={styles.aiChipIcon}>🤖</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.aiChipText} numberOfLines={2}>{suggestedValue}</Text>
          <Text style={styles.aiChipMeta}>{confidenceLabel} confidence · {sourceLabel(source)}</Text>
        </View>
        <Text style={styles.aiChipAction}>Use this</Text>
      </Pressable>
    );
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
          {renderSuggestionChip('headline', headline)}

          <Pressable
            style={[styles.aiButton, (!headline.trim() || analyzing) && styles.buttonDisabled]}
            onPress={requestAiAssist}
            disabled={!headline.trim() || analyzing}
          >
            {analyzing ? <ActivityIndicator size="small" color={theme.colors.orange} /> : <Text style={styles.aiButtonIcon}>🤖</Text>}
            <Text style={styles.aiButtonText}>{analyzing ? 'AI is analyzing your video…' : 'Let AI help fill this in'}</Text>
          </Pressable>
          {!!aiError && <Text style={styles.error}>{aiError}</Text>}

          <Text style={styles.sectionHeading}>The 5 W's — Describe what you witnessed</Text>

          <Text style={styles.label}>Who was involved?</Text>
          <TextInput
            style={styles.input}
            value={who}
            onChangeText={setWho}
            placeholder="Names, titles, or descriptions of people involved"
            placeholderTextColor={theme.colors.gray}
          />
          {renderSuggestionChip('who', who)}

          <Text style={styles.label}>What happened?</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={what}
            onChangeText={setWhat}
            placeholder="Describe what you saw happen, in your own words"
            placeholderTextColor={theme.colors.gray}
            multiline
          />
          {renderSuggestionChip('what', what)}

          <Text style={styles.label}>Where?</Text>
          {isLive && locationLat != null && (
            <View style={styles.gpsBadge}>
              <Ionicons name="location" size={13} color={theme.colors.success} />
              <Text style={styles.gpsBadgeText}>GPS location captured automatically</Text>
            </View>
          )}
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
          {renderSuggestionChip('where_text', whereText)}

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
          {renderSuggestionChip('when_happened', whenHappened)}

          <Text style={styles.label}>Why is this newsworthy?</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={why}
            onChangeText={setWhy}
            placeholder="Why should people see this?"
            placeholderTextColor={theme.colors.gray}
            multiline
          />
          {renderSuggestionChip('why', why)}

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
  gpsBadge: {
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderColor: '#d0f0e0',
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  gpsBadgeText: { color: '#065F46', fontFamily: theme.fonts.body, fontSize: 12 },
  aiButton: {
    alignItems: 'center',
    backgroundColor: '#FEF3E6',
    borderColor: '#FED7AA',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    marginTop: 10,
    paddingVertical: 13,
  },
  aiButtonIcon: { fontSize: 16 },
  aiButtonText: { color: theme.colors.orange, fontFamily: theme.fonts.headingMedium, fontSize: 14 },
  aiChip: {
    alignItems: 'center',
    backgroundColor: '#FEF3E6',
    borderColor: '#FED7AA',
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  aiChipIcon: { fontSize: 14 },
  aiChipText: { color: '#92400E', fontFamily: theme.fonts.body, fontSize: 12 },
  aiChipMeta: { color: '#B9803F', fontFamily: theme.fonts.body, fontSize: 10, marginTop: 1 },
  aiChipAction: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold, fontSize: 11 },
  selectText: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 15 },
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
