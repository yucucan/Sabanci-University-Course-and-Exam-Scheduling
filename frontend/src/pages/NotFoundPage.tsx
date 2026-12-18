import { t } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';

// Any route the workspace does not know.
export default function NotFoundPage() {
  return (
    <div>
      <PageHeading title='notFound.pageNotFound' description='notFound.useTheNavigationToReturn' />
      <a className="button primary" href="#dashboard">
        {t('notFound.goToOverview')}
      </a>
    </div>
  );
}
