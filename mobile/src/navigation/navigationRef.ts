import { createNavigationContainerRef } from '@react-navigation/native';

// Lets code outside the component tree (push-notification tap handling,
// the offline-reconnect prompt) navigate without needing a prop-drilled
// `navigation` object. Untyped on purpose -- the root can render either
// AuthStack or MainTabs, so there's no single param list to type this
// against; callers cast `as any` the same way cross-tab navigation already
// does elsewhere in this app (see AssignmentsScreen's goRecord()).
export const navigationRef = createNavigationContainerRef<any>();

export function navigateFromRoot(name: string, params?: object) {
  if (navigationRef.isReady()) {
    (navigationRef as any).navigate(name, params);
  }
}
