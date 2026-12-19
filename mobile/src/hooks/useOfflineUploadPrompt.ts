import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { listPendingDrafts } from '../lib/drafts';
import { navigateFromRoot } from '../navigation/navigationRef';

// Distinct from RecordScreen's own mount-time resume check (which only
// fires if the reporter happens to open the Record tab, and only ever
// surfaces one draft at a time). This fires app-wide the moment
// connectivity actually returns, which is the trigger the prompt asked for
// ("You have N unsent report(s). Upload now?") -- a reporter who recorded
// offline and backgrounded the app should see this without having to go
// back to the camera tab first.
export function useOfflineUploadPrompt() {
  const wasOffline = useRef(false);
  const promptedThisReconnect = useRef(false);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      const isOnline = !!state.isConnected && state.isInternetReachable !== false;

      if (!isOnline) {
        wasOffline.current = true;
        promptedThisReconnect.current = false;
        return;
      }

      if (!wasOffline.current || promptedThisReconnect.current) return;
      wasOffline.current = false;
      promptedThisReconnect.current = true;

      const drafts = listPendingDrafts();
      if (!drafts.length) return;

      Alert.alert(
        'Back online',
        `You have ${drafts.length} unsent report${drafts.length === 1 ? '' : 's'}. Upload now?`,
        [
          { text: 'Later', style: 'cancel' },
          {
            text: 'Upload now',
            onPress: () => {
              const d = drafts[0];
              navigateFromRoot('Record', {
                screen: 'Upload',
                params: {
                  videoUri: d.videoUri,
                  telemetryUri: d.telemetryUri,
                  telemetryPackage: d.telemetryPackage,
                  durationSeconds: d.durationSeconds,
                  assignmentId: d.assignmentId,
                  assignmentTitle: d.assignmentTitle,
                  assignmentFeePerReport: d.assignmentFeePerReport,
                  assignmentFunded: d.assignmentFunded,
                },
              });
            },
          },
        ]
      );
    });

    return unsubscribe;
  }, []);
}
