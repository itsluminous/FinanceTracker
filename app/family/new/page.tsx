'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useSession } from '@/components/auth-handler';
import { LoadingScreen } from '@/components/loading-screen';
import { createFamily } from '@/lib/db/families';
import { t, type MessageKey } from '@/lib/i18n';
import { ROUTES } from '@/lib/landing';
import { useDocumentTitle } from '@/lib/use-document-title';

const familySchema = z.object({
  name: z.string().trim().min(1, t('family.new.nameRequired')).max(100, t('family.new.nameTooLong')),
  displayName: z
    .string()
    .trim()
    .min(1, t('family.new.yourNameRequired'))
    .max(200, t('family.new.yourNameTooLong')),
});

type FamilyForm = z.infer<typeof familySchema>;

export default function CreateFamilyPage() {
  const router = useRouter();
  const { db, user } = useSession();
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FamilyForm>({ resolver: zodResolver(familySchema) });
  useDocumentTitle(t('family.new.title'));

  if (!db || !user) return <LoadingScreen />;

  const onSubmit = async (form: FamilyForm) => {
    if (busy) return;
    setBusy(true);
    setFormError(null);
    const result = await createFamily(db, form.name, form.displayName);
    setBusy(false);
    if (result.ok) {
      router.replace(ROUTES.home);
      return;
    }
    setFormError(result.error === 'already_in_family' ? 'family.new.alreadyInFamily' : 'family.new.failed');
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>
            <h1>{t('family.new.title')}</h1>
          </CardTitle>
          <CardDescription>{t('family.new.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="family-name">{t('family.new.name')}</Label>
              <Input
                id="family-name"
                autoComplete="off"
                placeholder={t('family.new.namePlaceholder')}
                aria-required="true"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'family-name-error' : undefined}
                {...register('name')}
              />
              {errors.name && (
                <p id="family-name-error" className="text-sm text-destructive-text">
                  {errors.name.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="display-name">{t('family.new.yourName')}</Label>
              <Input
                id="display-name"
                autoComplete="name"
                placeholder={t('family.new.yourNamePlaceholder')}
                aria-required="true"
                aria-invalid={errors.displayName ? true : undefined}
                aria-describedby={errors.displayName ? 'display-name-error' : undefined}
                {...register('displayName')}
              />
              {errors.displayName && (
                <p id="display-name-error" className="text-sm text-destructive-text">
                  {errors.displayName.message}
                </p>
              )}
            </div>
            {formError && (
              <p role="alert" className="text-sm text-destructive-text">
                {t(formError)}
              </p>
            )}
            <Button type="submit" className="w-full" aria-disabled={busy || undefined}>
              {busy ? t('family.new.working') : t('family.new.submit')}
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => router.push(ROUTES.invitations)}>
              {t('family.new.seeInvitations')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
