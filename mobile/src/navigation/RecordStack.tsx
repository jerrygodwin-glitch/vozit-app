import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import RecordScreen from '../screens/RecordScreen';
import UploadScreen from '../screens/UploadScreen';
import type { TelemetryPackage } from '../services/TelemetryService';

// Optional assignment context, present when the reporter navigated here from
// the Assignments tab ("Join Assignment" or "Record Now") rather than the
// plain Record tab button -- threaded through to Upload so the submitted
// report can be tagged with assignment_id.
export type AssignmentRecordContext = {
  assignmentId: string;
  assignmentTitle: string;
  assignmentFeePerReport: number;
  assignmentFunded: boolean;
};

export type RecordStackParamList = {
  Record: AssignmentRecordContext | undefined;
  Upload: {
    videoUri: string;
    telemetryUri: string;
    telemetryPackage: TelemetryPackage;
    durationSeconds: number;
    // A small, low-bitrate audio-only recording captured alongside the
    // video (see RecordScreen's parallel expo-audio recorder) -- this is
    // what gets sent off for transcription, since the full video is far
    // too large for that (a 1080p 88s clip is 100+MB; Whisper's API caps
    // uploads at 25MB). Null for gallery-picked videos, which have no
    // parallel capture, and whenever the parallel recorder itself failed.
    audioUri: string | null;
  } & Partial<AssignmentRecordContext>;
};

const Stack = createNativeStackNavigator<RecordStackParamList>();

export default function RecordStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Record" component={RecordScreen} />
      <Stack.Screen name="Upload" component={UploadScreen} />
    </Stack.Navigator>
  );
}
