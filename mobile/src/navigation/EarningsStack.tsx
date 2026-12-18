import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import EarningsScreen from '../screens/EarningsScreen';
import PayoutSettingsScreen from '../screens/PayoutSettingsScreen';

export type EarningsStackParamList = {
  EarningsHome: undefined;
  PayoutSettings: undefined;
};

const Stack = createNativeStackNavigator<EarningsStackParamList>();

export default function EarningsStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="EarningsHome" component={EarningsScreen} />
      <Stack.Screen name="PayoutSettings" component={PayoutSettingsScreen} />
    </Stack.Navigator>
  );
}
