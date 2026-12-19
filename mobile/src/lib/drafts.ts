import { Directory, File, Paths } from 'expo-file-system';
import type { TelemetryPackage } from '../services/TelemetryService';

// Reads the same pending-reports/ directory RecordScreen.tsx already writes
// to (video + telemetry + an optional form-fields draft) -- this just lists
// what's sitting there so other screens (MyReportsScreen's "Draft" cards,
// the offline-reconnect prompt) can surface it without duplicating
// RecordScreen's own single-item resume-on-mount check.

export type PendingDraft = {
  reportId: string;
  videoUri: string;
  telemetryUri: string;
  telemetryPackage: TelemetryPackage;
  durationSeconds: number;
  headline: string | null;
  assignmentId?: string;
  assignmentTitle?: string;
  assignmentFeePerReport?: number;
  assignmentFunded?: boolean;
};

export function listPendingDrafts(): PendingDraft[] {
  try {
    const dir = new Directory(Paths.document, 'pending-reports');
    if (!dir.exists) return [];

    const videoFiles = dir.list().filter((e): e is File => e instanceof File && e.name.endsWith('.mp4'));
    const drafts: PendingDraft[] = [];

    for (const videoFile of videoFiles) {
      try {
        const reportId = videoFile.name.replace(/\.mp4$/, '');
        const telemetryFile = new File(dir, `${reportId}-telemetry.json`);
        if (!telemetryFile.exists) continue;
        const telemetryPackage: TelemetryPackage = JSON.parse(telemetryFile.textSync());

        let headline: string | null = null;
        let durationSeconds = telemetryPackage.readings.length;
        let assignmentFields: Partial<PendingDraft> = {};
        const draftFile = new File(dir, `${reportId}-draft.json`);
        if (draftFile.exists) {
          const draft = JSON.parse(draftFile.textSync());
          headline = draft.headline || null;
          if (typeof draft.durationSeconds === 'number') durationSeconds = draft.durationSeconds;
          assignmentFields = {
            assignmentId: draft.assignmentId,
            assignmentTitle: draft.assignmentTitle,
            assignmentFeePerReport: draft.assignmentFeePerReport,
            assignmentFunded: draft.assignmentFunded,
          };
        }

        drafts.push({
          reportId,
          videoUri: videoFile.uri,
          telemetryUri: telemetryFile.uri,
          telemetryPackage,
          durationSeconds,
          headline,
          ...assignmentFields,
        });
      } catch {
        // Skip a corrupted draft rather than failing the whole list.
      }
    }

    return drafts;
  } catch {
    return [];
  }
}
