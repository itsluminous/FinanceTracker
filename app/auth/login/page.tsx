'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DatabaseUnavailable } from '@/components/database-unavailable';
import { getDb } from '@/lib/db/client';
import { t, type MessageKey } from '@/lib/i18n';
import { resolveLanding } from '@/lib/landing';
import { authErrorKey } from '@/lib/auth-errors';

const authSchema = z.object({
  email: z.string().trim().email(t('auth.invalidEmail')),
  password: z.string().min(6, t('auth.shortPassword')),
});

type AuthFormData = z.infer<typeof authSchema>;

export default function LoginPage() {
  const router = useRouter();
  const [db] = useState(() => getDb());
  const [isSignUp, setIsSignUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);

  // Already signed in: go where sign-in would have sent you.
  useEffect(() => {
    if (!db) return;
    let cancelled = false;
    db.auth.getSession().then(async ({ data }) => {
      if (cancelled || !data.session) return;
      const route = await resolveLanding(db);
      if (!cancelled && route !== '/auth/login') router.replace(route);
    });
    return () => {
      cancelled = true;
    };
  }, [db, router]);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AuthFormData>({ resolver: zodResolver(authSchema) });

  if (!db) return <DatabaseUnavailable reason="unconfigured" />;

  const onSubmit = async (form: AuthFormData) => {
    setBusy(true);
    setFormError(null);
    setNotice(null);
    try {
      if (isSignUp) {
        const { data, error } = await db.auth.signUp({ email: form.email, password: form.password });
        if (error) {
          setFormError(authErrorKey(error));
          return;
        }
        if (!data.session) {
          // Confirm email is on: the account works once the link is opened.
          setNotice('auth.checkEmailBody');
          setIsSignUp(false);
          return;
        }
      } else {
        const { error } = await db.auth.signInWithPassword({ email: form.email, password: form.password });
        if (error) {
          setFormError(authErrorKey(error));
          return;
        }
      }
      router.replace(await resolveLanding(db));
    } catch (error) {
      setFormError(authErrorKey(error));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = () => {
    setIsSignUp((value) => !value);
    setFormError(null);
    setNotice(null);
  };

  const title = isSignUp ? t('auth.signUp.title') : t('auth.signIn.title');

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>
            <h1>{title}</h1>
          </CardTitle>
          <CardDescription>{isSignUp ? t('auth.signUp.description') : t('auth.signIn.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          {notice && (
            <div role="status" className="mb-4 rounded-md border border-border bg-muted p-3 text-sm">
              <p className="font-medium">{t('auth.checkEmailTitle')}</p>
              <p className="text-muted-foreground">{t(notice)}</p>
            </div>
          )}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="email">{t('auth.email')}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder={t('auth.emailPlaceholder')}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? 'email-error' : undefined}
                {...register('email')}
                disabled={busy}
              />
              {errors.email && (
                <p id="email-error" className="text-sm text-destructive">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">{t('auth.password')}</Label>
              <Input
                id="password"
                type="password"
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                aria-invalid={errors.password ? true : undefined}
                aria-describedby={errors.password ? 'password-error' : undefined}
                {...register('password')}
                disabled={busy}
              />
              {errors.password && (
                <p id="password-error" className="text-sm text-destructive">
                  {errors.password.message}
                </p>
              )}
            </div>

            {formError && (
              <p role="alert" className="text-sm text-destructive">
                {t(formError)}
              </p>
            )}

            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? t('auth.working') : isSignUp ? t('auth.signUp.submit') : t('auth.signIn.submit')}
            </Button>

            <div className="text-center text-sm">
              <button
                type="button"
                onClick={switchMode}
                className="text-primary underline-offset-4 hover:underline focus-visible:underline"
                disabled={busy}
              >
                {isSignUp ? t('auth.signUp.switch') : t('auth.signIn.switch')}
              </button>
            </div>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
