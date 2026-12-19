import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AssignmentsScreen from '../screens/AssignmentsScreen';
import AssignmentDetailScreen from '../screens/AssignmentDetailScreen';
import type { Assignment } from '../types/assignment';

export type AssignmentsStackParamList = {
  AssignmentsHome: undefined;
  // The list screen already has the full assignment loaded -- pass it
  // through directly instead of re-fetching it. A deep link or notification
  // tap only has the id, so the screen self-fetches in that case instead.
  AssignmentDetail: { assignment: Assignment } | { assignmentId: string };
};

const Stack = createNativeStackNavigator<AssignmentsStackParamList>();

export default function AssignmentsStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="AssignmentsHome" component={AssignmentsScreen} />
      <Stack.Screen name="AssignmentDetail" component={AssignmentDetailScreen} />
    </Stack.Navigator>
  );
}
