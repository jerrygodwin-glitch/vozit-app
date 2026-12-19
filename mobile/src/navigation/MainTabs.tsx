import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { BottomTabBarButtonProps } from '@react-navigation/bottom-tabs';
import type { NavigatorScreenParams } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../theme';
import HomeStack, { type HomeStackParamList } from './HomeStack';
import AssignmentsStack from './AssignmentsStack';
import RecordStack, { type RecordStackParamList } from './RecordStack';
import EarningsStack, { type EarningsStackParamList } from './EarningsStack';
import ProfileStack from './ProfileStack';

export type MainTabParamList = {
  // Accepts nested params so MyReportsScreen can deep-link into HomeStack's
  // existing ReportDetail screen rather than duplicating it.
  Home: NavigatorScreenParams<HomeStackParamList> | undefined;
  Assignments: undefined;
  // Accepts nested params so "Record Now" on an assignment can deep-link
  // into RecordStack's own Record screen with assignment context attached.
  Record: NavigatorScreenParams<RecordStackParamList> | undefined;
  // Accepts nested params so Profile's "Payout Settings" menu item can
  // deep-link into EarningsStack's existing PayoutSettings screen rather
  // than duplicating it.
  Earnings: NavigatorScreenParams<EarningsStackParamList> | undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

// The Record tab's button floats above the bar instead of sitting inline with
// the other four, so it needs its own tabBarButton rather than an icon tweak.
function RecordTabButton({ onPress, accessibilityState }: BottomTabBarButtonProps) {
  const focused = !!accessibilityState?.selected;
  return (
    <Pressable onPress={onPress} style={styles.recordButtonWrap}>
      <View style={[styles.recordButton, focused && styles.recordButtonFocused]}>
        <Ionicons name="camera" size={26} color={theme.colors.white} />
      </View>
    </Pressable>
  );
}

export default function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.orange,
        tabBarInactiveTintColor: theme.colors.gray,
        tabBarStyle: styles.tabBar,
        tabBarLabelStyle: styles.tabBarLabel,
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeStack}
        options={{
          tabBarIcon: ({ color, size }) => <Ionicons name="home" color={color} size={size} />,
        }}
      />
      <Tab.Screen
        name="Assignments"
        component={AssignmentsStack}
        options={{
          title: 'Assign',
          tabBarIcon: ({ color, size }) => <Ionicons name="clipboard" color={color} size={size} />,
        }}
      />
      <Tab.Screen
        name="Record"
        component={RecordStack}
        options={{
          tabBarLabel: '',
          tabBarButton: (props) => <RecordTabButton {...props} />,
        }}
      />
      <Tab.Screen
        name="Earnings"
        component={EarningsStack}
        options={{
          tabBarIcon: ({ color, size }) => <Ionicons name="cash" color={color} size={size} />,
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileStack}
        options={{
          tabBarIcon: ({ color, size }) => <Ionicons name="person" color={color} size={size} />,
        }}
      />
    </Tab.Navigator>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: theme.colors.white,
    borderTopColor: theme.colors.lightBorder,
    borderTopWidth: 1,
    height: 64,
    paddingBottom: 8,
    paddingTop: 6,
  },
  tabBarLabel: {
    fontFamily: theme.fonts.bodyMedium,
    fontSize: 11,
  },
  recordButtonWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    top: -18,
  },
  recordButton: {
    alignItems: 'center',
    backgroundColor: theme.colors.orange,
    borderRadius: 26,
    elevation: 6,
    height: 52,
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    width: 52,
  },
  recordButtonFocused: {
    backgroundColor: theme.colors.deepBlue,
  },
});
