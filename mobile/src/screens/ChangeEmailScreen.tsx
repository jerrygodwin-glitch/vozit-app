import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { useAppTheme } from '../theme/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { authedFetch } from '../lib/api';

type Props = NativeStackScreenProps<ProfileStackParamList, 'ChangeEmail'>;

export default function ChangeEmailScreen({ navigation }: Props) {
  const { colors, fonts } = useAppTheme();
  const { session, signOut } = useAuth();
  const styles = makeStyles(colors, fonts);
  const [password, setPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setSaving(true);
    try {
      const res = await authedFetch('/api/account/email', {
        method: 'POST',
        body: JSON.stringify({ password, newEmail: newEmail.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not change your email.');
      Alert.alert('Email changed', "Your email has been updated. You'll need to sign back in with your new address.", [
        {
          text: 'OK',
          onPress: async () => {
            await signOut();
          },
        },
      ]);
    } catch (e: any) {
      Alert.alert('Could not change email', e.message || 'Please try again.');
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
        <Text style={styles.headerTitle}>Change Email</Text>
        <View style={styles.backButton} />
      </View>

      <Text style={styles.currentEmailText}>Current email: {session?.user?.email || '...'}</Text>

      <Text style={styles.fieldLabel}>Password</Text>
      <TextInput style={styles.input} value={password} onChangeText={setPassword} secureTextEntry placeholderTextColor={colors.gray} />

      <Text style={styles.fieldLabel}>New Email</Text>
      <TextInput
        style={styles.input}
        value={newEmail}
        onChangeText={setNewEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        placeholderTextColor={colors.gray}
      />

      <Pressable style={styles.saveButton} onPress={handleSave} disabled={saving || !password || !newEmail}>
        {saving ? <ActivityIndicator color={colors.white} /> : <Text style={styles.saveButtonText}>Change Email</Text>}
      </Pressable>
    </ScrollView>
  );
}

function makeStyles(colors: any, fonts: any) {
  return StyleSheet.create({
    flex: { backgroundColor: colors.bone, flex: 1 },
    scrollContent: { padding: 16, paddingBottom: 48, paddingTop: 54 },

    header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
    backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
    headerTitle: { color: colors.dark, fontFamily: fonts.heading, fontSize: 18 },

    currentEmailText: { color: colors.gray, fontFamily: fonts.body, fontSize: 12, marginBottom: 10 },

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
