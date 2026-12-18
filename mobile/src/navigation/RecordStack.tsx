import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import RecordScreen from '../screens/RecordScreen';
import UploadScreen from '../screens/UploadScreen';
import type { TelemetryPackage } from '../services/TelemetryService';

export type RecordStackParamList = {
  Record: undefined;
  Upload: { videoUri: string; telemetryUri: string; telemetryPackage: TelemetryPackage; durationSeconds: number };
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
