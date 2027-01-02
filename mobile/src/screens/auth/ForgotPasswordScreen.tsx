import React, { useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { AuthStackParamList } from '../../navigation/AuthStack';
import { API_BASE } from '../../lib/api';
import { theme } from '../../theme';

type Props = NativeStackScreenProps<AuthStackParamList, 'ForgotPassword'>;

// Mirrors the website's /auth/forgot-password page -- same unauthenticated
// endpoint, same "always say sent" wording so the response can't be used to
// probe which emails have accounts.
export default function ForgotPasswordScreen({ navigation }: Props) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || 'Something went wrong. Please try again.');
      } else {
        setSent(true);
      }
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    }
    setLoading(false);
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Image source={require('../../../assets/logo.png')} style={styles.logo} />
        <Text style={styles.title}>Reset your password</Text>
        <Text style={styles.subtitle}>We'll email you a link to set a new one.</Text>

        {sent ? (
          <View style={styles.sentBox}>
            <Ionicons name="checkmark-circle-outline" size={22} color="#065F46" />
            <Text style={styles.sentText}>
              If an account exists for {email.trim()}, a reset link is on its way. Check your inbox.
            </Text>
          </View>
        ) : (
          <>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              placeholder="you@example.com"
              placeholderTextColor={theme.colors.gray}
            />
            {!!error && <Text style={styles.error}>{error}</Text>}
            <Pressable
              style={[styles.button, (loading || !email.trim()) && styles.buttonDisabled]}
              onPress={send}
              disabled={loading || !email.trim()}
            >
              <Text style={styles.buttonText}>{loading ? 'Sending…' : 'Send reset link'}</Text>
            </Pressable>
          </>
        )}

        <Pressable onPress={() => navigation.goBack()} style={styles.toggleLink}>
          <Text style={styles.toggleText}>Back to sign in</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  scrollContent: { alignItems: 'center', flexGrow: 1, justifyContent: 'center', padding: 28 },
  logo: { borderRadius: 14, height: 56, marginBottom: 8, width: 56 },
  title: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 20, marginTop: 8, textAlign: 'center' },
  subtitle: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, marginTop: 4, marginBottom: 24, textAlign: 'center' },
  label: {
    alignSelf: 'flex-start',
    color: theme.colors.dark,
    fontFamily: theme.fonts.bodySemiBold,
    fontSize: 13,
    marginBottom: 6,
  },
  input: {
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 12,
    borderWidth: 1,
    color: theme.colors.dark,
    fontFamily: theme.fonts.body,
    fontSize: 15,
    paddingHorizontal: 14,
    paddingVertical: 12,
    width: '100%',
  },
  error: { color: '#d23b2e', fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 10 },
  button: {
    alignItems: 'center',
    backgroundColor: theme.colors.orange,
    borderRadius: 14,
    marginTop: 18,
    paddingVertical: 15,
    width: '100%',
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 16 },
  sentBox: {
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 10,
    padding: 16,
    width: '100%',
  },
  sentText: { color: '#065F46', flex: 1, fontFamily: theme.fonts.body, fontSize: 13, lineHeight: 18 },
  toggleLink: { marginTop: 20 },
  toggleText: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
});
