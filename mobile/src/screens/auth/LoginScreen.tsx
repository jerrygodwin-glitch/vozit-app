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
import { signInWithOAuthProvider } from '../../lib/oauth';
import { theme } from '../../theme';

type Props = NativeStackScreenProps<AuthStackParamList, 'Login'>;

export default function LoginScreen({ navigation }: Props) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'google' | 'facebook' | null>(null);

  async function handleSignIn() {
    setError('');
    setLoading(true);
    const { error: signInError } = await signIn(email.trim(), password);
    setLoading(false);
    if (signInError) setError(signInError);
  }

  async function handleOAuth(provider: 'google' | 'facebook') {
    setError('');
    setOauthLoading(provider);
    const { error: oauthError } = await signInWithOAuthProvider(provider);
    setOauthLoading(null);
    if (oauthError) setError(oauthError);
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
        <View style={styles.passwordRow}>
          <TextInput
            style={styles.passwordInput}
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            placeholder="••••••••"
            placeholderTextColor={theme.colors.gray}
          />
          <Pressable onPress={() => setShowPassword((v) => !v)} style={styles.showPasswordButton}>
            <Text style={styles.showPasswordText}>{showPassword ? 'Hide' : 'Show'}</Text>
          </Pressable>
        </View>

        {!!error && <Text style={styles.error}>{error}</Text>}

        <Pressable onPress={() => navigation.navigate('ForgotPassword')} style={styles.forgotLink}>
          <Text style={styles.forgotText}>Forgot password?</Text>
        </Pressable>

        <Pressable
          style={[styles.button, !canSubmit && styles.buttonDisabled]}
          onPress={handleSignIn}
          disabled={!canSubmit}
        >
          <Text style={styles.buttonText}>{loading ? 'Signing in…' : 'Sign In'}</Text>
        </Pressable>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>or continue with</Text>
          <View style={styles.dividerLine} />
        </View>

        <View style={styles.oauthRow}>
          <Pressable
            style={[styles.oauthButton, !!oauthLoading && styles.buttonDisabled]}
            onPress={() => handleOAuth('google')}
            disabled={!!oauthLoading}
          >
            <Text style={styles.oauthButtonText}>
              {oauthLoading === 'google' ? 'Opening…' : 'Google'}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.oauthButton, !!oauthLoading && styles.buttonDisabled]}
            onPress={() => handleOAuth('facebook')}
            disabled={!!oauthLoading}
          >
            <Text style={styles.oauthButtonText}>
              {oauthLoading === 'facebook' ? 'Opening…' : 'Facebook'}
            </Text>
          </Pressable>
        </View>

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
  passwordRow: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    width: '100%',
  },
  passwordInput: {
    color: theme.colors.dark,
    flex: 1,
    fontFamily: theme.fonts.body,
    fontSize: 15,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  showPasswordButton: { paddingHorizontal: 14 },
  showPasswordText: { color: theme.colors.blue, fontFamily: theme.fonts.bodySemiBold, fontSize: 12 },
  error: { color: '#d23b2e', fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 12 },
  forgotLink: { alignSelf: 'flex-end', marginTop: 10 },
  forgotText: { color: theme.colors.blue, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },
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
  dividerRow: { alignItems: 'center', flexDirection: 'row', marginTop: 22, width: '100%' },
  dividerLine: { backgroundColor: theme.colors.lightBorder, flex: 1, height: 1 },
  dividerText: {
    color: theme.colors.gray,
    fontFamily: theme.fonts.body,
    fontSize: 12,
    marginHorizontal: 10,
  },
  oauthRow: { flexDirection: 'row', gap: 10, marginTop: 16, width: '100%' },
  oauthButton: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 14,
    borderWidth: 1,
    flex: 1,
    paddingVertical: 13,
  },
  oauthButtonText: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 14 },
  toggleLink: { marginTop: 20 },
  toggleText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13 },
  toggleTextBold: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold },
});
