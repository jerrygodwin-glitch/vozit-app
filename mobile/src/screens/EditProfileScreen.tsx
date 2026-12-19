import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { API_BASE } from '../lib/api';

type Props = NativeStackScreenProps<ProfileStackParamList, 'EditProfile'>;

function initialsOf(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  );
}

export default function EditProfileScreen({ navigation }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [username, setUsername] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [country, setCountry] = useState<string | null>(null);

  const load = useCallback(async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) return;
    const { data } = await supabase.from('users').select('username, display_name, bio, avatar_url, country').eq('id', userId).single();
    if (data) {
      setUsername(data.username);
      setDisplayName(data.display_name || '');
      setBio(data.bio || '');
      setAvatarUrl(data.avatar_url);
      setCountry(data.country);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function pickAvatar() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Allow photo access to change your profile picture.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (result.canceled || !result.assets?.[0]) return;

    const asset = result.assets[0];
    setUploadingAvatar(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error('not signed in');

      const filename = asset.uri.split('/').pop() || 'avatar.jpg';
      const ext = filename.split('.').pop()?.toLowerCase() || 'jpg';
      const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';

      const form = new FormData();
      form.append('avatar', { uri: asset.uri, name: filename, type: mime } as any);

      const res = await fetch(`${API_BASE}/api/account/avatar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      setAvatarUrl(json.avatar_url);
    } catch (e: any) {
      Alert.alert('Could not upload photo', e.message || 'Please try again.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function save() {
    if (displayName.trim().length === 0) {
      Alert.alert('Display name required', 'Please enter a display name.');
      return;
    }
    setSaving(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error('not signed in');

      const res = await fetch(`${API_BASE}/api/account/profile`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_name: displayName.trim(), bio: bio.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Save failed');
      navigation.goBack();
    } catch (e: any) {
      Alert.alert('Could not save', e.message || 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.centerWrap}>
        <ActivityIndicator color={theme.colors.orange} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.scrollContent}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Edit Profile</Text>
        <View style={styles.backButton} />
      </View>

      <Pressable style={styles.avatarWrap} onPress={pickAvatar} disabled={uploadingAvatar}>
        {avatarUrl ? (
          <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
        ) : (
          <LinearGradient colors={[theme.colors.orange, theme.colors.deepBlue]} style={styles.avatarGradient}>
            <Text style={styles.avatarInitials}>{initialsOf(displayName || username)}</Text>
          </LinearGradient>
        )}
        <View style={styles.editBadge}>
          {uploadingAvatar ? <ActivityIndicator size="small" color={theme.colors.white} /> : <Ionicons name="camera" size={14} color={theme.colors.white} />}
        </View>
      </Pressable>
      <Text style={styles.changePhotoText}>Change Photo</Text>

      <Text style={styles.fieldLabel}>Display Name</Text>
      <TextInput
        style={styles.input}
        value={displayName}
        onChangeText={setDisplayName}
        maxLength={50}
        placeholder="Your name"
        placeholderTextColor={theme.colors.gray}
      />

      <Text style={styles.fieldLabel}>Bio</Text>
      <TextInput
        style={[styles.input, styles.bioInput]}
        value={bio}
        onChangeText={setBio}
        maxLength={280}
        multiline
        placeholder="Tell people a bit about yourself"
        placeholderTextColor={theme.colors.gray}
      />
      <Text style={styles.charCount}>{bio.length} / 280</Text>

      <Text style={styles.fieldLabel}>Username</Text>
      <View style={[styles.input, styles.readOnlyInput]}>
        <Text style={styles.readOnlyText}>@{username}</Text>
      </View>

      <Text style={styles.fieldLabel}>Country</Text>
      <View style={[styles.input, styles.readOnlyInput]}>
        <Text style={styles.readOnlyText}>{country || 'Not set'}</Text>
      </View>
      <Text style={styles.helperText}>Your country is used for identity verification and payouts, so it can't be changed here. Contact support if it's wrong.</Text>

      <Pressable style={styles.saveButton} onPress={save} disabled={saving}>
        {saving ? <ActivityIndicator color={theme.colors.white} /> : <Text style={styles.saveButtonText}>Save Changes</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  centerWrap: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 48, paddingTop: 54 },

  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
  backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },

  avatarWrap: { alignSelf: 'center', marginBottom: 8 },
  avatarImage: { borderRadius: 48, height: 96, width: 96 },
  avatarGradient: { alignItems: 'center', borderRadius: 48, height: 96, justifyContent: 'center', width: 96 },
  avatarInitials: { color: theme.colors.white, fontFamily: theme.fonts.heading, fontSize: 30 },
  editBadge: {
    alignItems: 'center',
    backgroundColor: theme.colors.dark,
    borderColor: theme.colors.bone,
    borderRadius: 13,
    borderWidth: 2,
    bottom: 0,
    height: 26,
    justifyContent: 'center',
    position: 'absolute',
    right: 0,
    width: 26,
  },
  changePhotoText: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold, fontSize: 13, textAlign: 'center', marginBottom: 24 },

  fieldLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13, marginBottom: 6, marginTop: 14 },
  input: {
    backgroundColor: theme.colors.white,
    borderRadius: 12,
    color: theme.colors.dark,
    fontFamily: theme.fonts.body,
    fontSize: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  bioInput: { height: 90, textAlignVertical: 'top' },
  charCount: { alignSelf: 'flex-end', color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 4 },
  readOnlyInput: { backgroundColor: theme.colors.lightBorder },
  readOnlyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 14 },
  helperText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 6 },

  saveButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 14, marginTop: 28, paddingVertical: 15 },
  saveButtonText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 15 },
});
