import React from 'react';
import { Pressable, SafeAreaView, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RecordStackParamList } from '../navigation/RecordStack';
import { theme } from '../theme';

type Props = NativeStackScreenProps<RecordStackParamList, 'Upload'>;

// Placeholder per this prompt's own scope -- the real 5-W's form and submit
// flow comes in a later prompt. Shows what RecordScreen handed off so that
// hand-off can be checked.
export default function UploadScreen({ route, navigation }: Props) {
  const { videoUri, telemetryUri, telemetryPackage } = route.params;

  return (
    <SafeAreaView style={styles.container}>
      <Pressable onPress={() => navigation.goBack()} style={styles.back}>
        <Ionicons name="chevron-back" size={22} color={theme.colors.dark} />
      </Pressable>
      <Text style={styles.label}>Submit Report</Text>
      <Text style={styles.line}>Video: {videoUri}</Text>
      <Text style={styles.line}>Telemetry file: {telemetryUri}</Text>
      <Text style={styles.line}>{telemetryPackage.readings.length} telemetry readings captured</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center', paddingHorizontal: 24 },
  back: { left: 16, position: 'absolute', top: 16 },
  label: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 20, marginBottom: 10 },
  line: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 4, textAlign: 'center' },
});
