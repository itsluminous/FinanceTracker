import { useEffect } from 'react';
import { t } from '@/lib/i18n';

/**
 * Names the browser tab after the page, so each page has its own title and
 * screen readers announce the change after a move to another page.
 */
export function useDocumentTitle(page: string | null): void {
  useEffect(() => {
    document.title = page ? t('app.pageTitle', { page }) : t('app.title');
  }, [page]);
}
