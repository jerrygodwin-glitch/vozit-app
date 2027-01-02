import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { useAppTheme } from '../theme/ThemeContext';
import { authedFetch } from '../lib/api';

type Props = NativeStackScreenProps<ProfileStackParamList, 'ChangePassword'>;

export default function ChangePasswordScreen({ navigation }: Props) {
  const { colors, fonts } = useAppTheme();
  const styles = makeStyles(colors, fonts);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (newPassword !== confirmPassword) {
      Alert.alert("Passwords don't match", 'Double-check your new password.');
      return;
    }
    setSaving(true);
    try {
      const res = await authedFetch('/api/account/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.details?.join(' ') || json.error || 'Could not change your password.');
      Alert.alert('Password changed', 'Your password has been updated.', [{ text: 'OK', onPress: () => navigation.goBack() }]);
    } catch (e: any) {
      Alert.alert('Could not change password', e.message || 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.scrollContent}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Change Password</Text>
        <View style={styles.backButton} />
      </View>

      <Text style={styles.fieldLabel}>Current Password</Text>
      <TextInput style={styles.input} value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry placeholderTextColor={colors.gray} />

      <Text style={styles.fieldLabel}>New Password</Text>
      <TextInput style={styles.input} value={newPassword} onChangeText={setNewPassword} secureTextEntry placeholderTextColor={colors.gray} />

      <Text style={styles.fieldLabel}>Confirm New Password</Text>
      <TextInput style={styles.input} value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry placeholderTextColor={colors.gray} />

      <Pressable style={styles.saveButton} onPress={handleSave} disabled={saving}>
        {saving ? <ActivityIndicator color={colors.white} /> : <Text style={styles.saveButtonText}>Change Password</Text>}
      </Pressable>
    </ScrollView>
  );
}

function makeStyles(colors: any, fonts: any) {
  return StyleSheet.create({
    flex: { backgroundColor: colors.bone, flex: 1 },
    scrollContent: { padding: 16, paddingBottom: 48, paddingTop: 54 },

    header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
    backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
    headerTitle: { color: colors.dark, fontFamily: fonts.heading, fontSize: 18 },

    fieldLabel: { color: colors.dark, fontFamily: fonts.bodySemiBold, fontSize: 13, marginBottom: 6, marginTop: 14 },
    input: {
      backgroundColor: colors.white,
      borderRadius: 12,
      color: colors.dark,
      fontFamily: fonts.body,
      fontSize: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },

    saveButton: { alignItems: 'center', backgroundColor: colors.orange, borderRadius: 14, marginTop: 28, paddingVertical: 15 },
    saveButtonText: { color: colors.white, fontFamily: fonts.bodySemiBold, fontSize: 15 },
  });
}
