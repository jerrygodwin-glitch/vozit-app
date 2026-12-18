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
