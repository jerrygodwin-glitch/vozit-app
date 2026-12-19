import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { useAuth } from '../contexts/AuthContext';
import AuthStack from './AuthStack';
import MainTabs from './MainTabs';
import { navigationRef } from './navigationRef';

// Only the custom `vozit://` scheme is wired up for now -- true universal
// links (tapping a vozit.net/report/123 web link) need an Apple associated-
// domains entitlement plus a `.well-known/apple-app-site-association` file
// on the web app and an Android `assetlinks.json`, none of which exist yet.
// That's parked as separate follow-up infra work, not done here.
const linking = {
  prefixes: ['vozit://'],
  config: {
    screens: {
      Home: { screens: { ReportDetail: 'report/:reportId' } },
      Assignments: { screens: { AssignmentDetail: 'assignment/:assignmentId' } },
      Earnings: { screens: { EarningsHome: 'earnings' } },
    },
  },
};

export default function RootNavigator() {
  const { session } = useAuth();
  return (
    <NavigationContainer ref={navigationRef} linking={linking}>
      {session ? <MainTabs /> : <AuthStack />}
    </NavigationContainer>
  );
}
