import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { authedFetch } from '../lib/api';
import { navigateFromRoot } from '../navigation/navigationRef';

// Centralizes what NotificationSettingsScreen already built in isolation --
// permission + native-token registration -- and adds the piece that was
// still missing: routing a tapped notification to the right screen, and
// clearing the badge when the app opens.
//
// Registers the NATIVE device token (getDevicePushTokenAsync), never Expo's
// relay token (getExpoPushTokenAsync) -- the backend's send functions
// (src/lib/push-notifications.ts) call raw APNs/FCM directly and can't
// deliver to an Expo-format token at all.

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function registerForPushNotifications(): Promise<boolean> {
  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== 'granted') return false;

    const { data } = await Notifications.getDevicePushTokenAsync();
    const token = typeof data === 'string' ? data : (data as any)?.data ?? String(data);
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    const deviceInfo = `${Device.modelName ?? 'unknown'} / ${Platform.OS} ${Device.osVersion ?? ''}`.trim();

    const res = await authedFetch('/api/notifications/register-token', {
      method: 'POST',
      body: JSON.stringify({ platform, token, device_info: deviceInfo }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// data.type values that are actually sent today (src/lib/push-notifications.ts
// call sites, plus src/app/api/internal/send-push for the Ground Truth
// Dividend attribution engine). report_licensed / verification_complete
// still have no real sender -- not handled here, nothing fabricated to
// route to.
function routeNotificationTap(data: Record<string, any> | undefined) {
  if (!data?.type) return;
  switch (data.type) {
    case 'assignment_joined':
      navigateFromRoot('Assignments', { screen: 'AssignmentDetail', params: { assignmentId: data.assignmentId } });
      break;
    case 'payout_completed':
    case 'ground_truth_dividend':
      navigateFromRoot('Earnings', { screen: 'EarningsHome' });
      break;
    default:
      break;
  }
}

export function attachNotificationResponseListener(): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    routeNotificationTap(response.notification.request.content.data as Record<string, any> | undefined);
  });
  return () => sub.remove();
}

export async function clearBadge(): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(0);
  } catch {}
}
