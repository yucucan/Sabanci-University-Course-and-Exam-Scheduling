import { t } from '../i18n.js';
import { PageHeading } from '../ui.jsx';
import { usePages } from './store.js';

// Any route the workspace does not know.
export default function NotFoundPage() {
  const [, ref] = usePages((p) => p.view());
  return (
    <div ref={ref}>
      <PageHeading title="Page not found" description="Use the navigation to return to your workspace." />
      <a className="button primary" href="#dashboard">
        {t('Go to overview')}
      </a>
    </div>
  );
}
