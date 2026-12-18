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
import { useAuth } from '../../contexts/AuthContext';
import { theme } from '../../theme';

type Props = NativeStackScreenProps<AuthStackParamList, 'Register'>;

// Mirrors src/lib/security.ts validatePassword on the website — the server is
// still the source of truth and returns its own error text on failure, this
// is just an upfront hint so people aren't guessing.
const PASSWORD_HINT = 'At least 8 characters, with uppercase, lowercase, a number, and a symbol.';

export default function RegisterScreen({ navigation }: Props) {
  const { signUp } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function handleRegister() {
    setError('');
    setLoading(true);
    const { error: signUpError } = await signUp({
      email: email.trim(),
      password,
      displayName: displayName.trim() || username.trim(),
      username: username.trim(),
      termsAccepted: agreed,
    });
    setLoading(false);
    if (signUpError) setError(signUpError);
    else setSubmitted(true);
  }

  const canSubmit = !loading && !!email.trim() && !!username.trim() && password.length >= 8 && agreed;

  if (submitted) {
    return (
      <View style={styles.flex}>
        <View style={styles.confirmWrap}>
          <Ionicons name="mail-outline" size={48} color={theme.colors.orange} />
          <Text style={styles.confirmTitle}>Check your email</Text>
          <Text style={styles.confirmBody}>
            We sent a verification link to {email.trim()}. Tap it, then come back here and sign in.
          </Text>
          <Pressable style={styles.button} onPress={() => navigation.replace('Login')}>
            <Text style={styles.buttonText}>Go to Sign In</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Image source={require('../../../assets/logo.png')} style={styles.logo} />
        <Text style={styles.tagline}>I was there...</Text>

        <Text style={styles.label}>Display name</Text>
        <TextInput
          style={styles.input}
          value={displayName}
          onChangeText={setDisplayName}
          placeholder="Jane Reporter"
          placeholderTextColor={theme.colors.gray}
        />

        <Text style={styles.label}>Username</Text>
        <TextInput
          style={styles.input}
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="janereports"
          placeholderTextColor={theme.colors.gray}
        />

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

        <Text style={styles.label}>Password</Text>
        <TextInput
          style={styles.input}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          placeholder="••••••••"
          placeholderTextColor={theme.colors.gray}
        />
        <Text style={styles.hint}>{PASSWORD_HINT}</Text>

        {!!error && <Text style={styles.error}>{error}</Text>}

        <Pressable style={styles.checkboxRow} onPress={() => setAgreed((a) => !a)}>
          <View style={[styles.checkbox, agreed && styles.checkboxChecked]}>
            {agreed && <Ionicons name="checkmark" size={14} color={theme.colors.white} />}
          </View>
          <Text style={styles.checkboxLabel}>
            I agree to the Terms, Privacy Policy, and Cookie Policy.
          </Text>
        </Pressable>

        <Pressable
          style={[styles.button, !canSubmit && styles.buttonDisabled]}
          onPress={handleRegister}
          disabled={!canSubmit}
        >
          <Text style={styles.buttonText}>{loading ? 'Creating account…' : 'Create Account'}</Text>
        </Pressable>

        <Pressable onPress={() => navigation.navigate('Login')} style={styles.toggleLink}>
          <Text style={styles.toggleText}>
            Already have an account? <Text style={styles.toggleTextBold}>Sign in</Text>
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  scrollContent: { alignItems: 'center', flexGrow: 1, justifyContent: 'center', padding: 28 },
  logo: { borderRadius: 14, height: 56, marginBottom: 8, width: 56 },
  tagline: {
    color: theme.colors.orange,
    fontFamily: theme.fonts.body,
    fontSize: 14,
    fontStyle: 'italic',
    marginBottom: 20,
  },
  label: {
    alignSelf: 'flex-start',
    color: theme.colors.dark,
    fontFamily: theme.fonts.bodySemiBold,
    fontSize: 13,
    marginBottom: 6,
    marginTop: 12,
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
  hint: {
    alignSelf: 'flex-start',
    color: theme.colors.gray,
    fontFamily: theme.fonts.body,
    fontSize: 11,
    marginTop: 4,
  },
  error: { color: '#d23b2e', fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 12 },
  checkboxRow: { alignItems: 'flex-start', flexDirection: 'row', gap: 10, marginTop: 18, width: '100%' },
  checkbox: {
    alignItems: 'center',
    borderColor: theme.colors.gray,
    borderRadius: 5,
    borderWidth: 1.5,
    height: 20,
    justifyContent: 'center',
    marginTop: 1,
    width: 20,
  },
  checkboxChecked: { backgroundColor: theme.colors.orange, borderColor: theme.colors.orange },
  checkboxLabel: { color: theme.colors.gray, flex: 1, fontFamily: theme.fonts.body, fontSize: 12 },
  button: {
    alignItems: 'center',
    backgroundColor: theme.colors.orange,
    borderRadius: 14,
    marginTop: 22,
    paddingVertical: 15,
    width: '100%',
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 16 },
  toggleLink: { marginTop: 18 },
  toggleText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13 },
  toggleTextBold: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold },
  confirmWrap: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 32 },
  confirmTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 22, marginTop: 16 },
  confirmBody: {
    color: theme.colors.gray,
    fontFamily: theme.fonts.body,
    fontSize: 14,
    marginTop: 10,
    textAlign: 'center',
  },
});
