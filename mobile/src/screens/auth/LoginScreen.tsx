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
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { AuthStackParamList } from '../../navigation/AuthStack';
import { useAuth } from '../../contexts/AuthContext';
import { theme } from '../../theme';

type Props = NativeStackScreenProps<AuthStackParamList, 'Login'>;

export default function LoginScreen({ navigation }: Props) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSignIn() {
    setError('');
    setLoading(true);
    const { error: signInError } = await signIn(email.trim(), password);
    setLoading(false);
    if (signInError) setError(signInError);
  }

  const canSubmit = !loading && !!email.trim() && !!password;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Image source={require('../../../assets/logo.png')} style={styles.logo} />
        <Text style={styles.tagline}>I was there...</Text>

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

        {!!error && <Text style={styles.error}>{error}</Text>}

        <Pressable
          style={[styles.button, !canSubmit && styles.buttonDisabled]}
          onPress={handleSignIn}
          disabled={!canSubmit}
        >
          <Text style={styles.buttonText}>{loading ? 'Signing in…' : 'Sign In'}</Text>
        </Pressable>

        <Pressable onPress={() => navigation.navigate('Register')} style={styles.toggleLink}>
          <Text style={styles.toggleText}>
            Don't have an account? <Text style={styles.toggleTextBold}>Sign up</Text>
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  scrollContent: { alignItems: 'center', flexGrow: 1, justifyContent: 'center', padding: 28 },
  logo: { borderRadius: 18, height: 72, marginBottom: 10, width: 72 },
  tagline: {
    color: theme.colors.orange,
    fontFamily: theme.fonts.body,
    fontSize: 15,
    fontStyle: 'italic',
    marginBottom: 32,
  },
  label: {
    alignSelf: 'flex-start',
    color: theme.colors.dark,
    fontFamily: theme.fonts.bodySemiBold,
    fontSize: 13,
    marginBottom: 6,
    marginTop: 14,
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
  error: { color: '#d23b2e', fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 12 },
  button: {
    alignItems: 'center',
    backgroundColor: theme.colors.orange,
    borderRadius: 14,
    marginTop: 24,
    paddingVertical: 15,
    width: '100%',
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 16 },
  toggleLink: { marginTop: 20 },
  toggleText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13 },
  toggleTextBold: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold },
});
