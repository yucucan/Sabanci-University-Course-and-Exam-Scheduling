import { t } from '../i18n.js';
import { usePages } from './store.js';

// The welcome page (#login). The sidebar is hidden here (app.js).
export default function WelcomePage() {
  const [, ref] = usePages((p) => p.view());
  return (
    <section className="login" ref={ref}>
      <img src="defterdar.svg" alt="" />
      <h1>{t('Welcome to Defterdar')}</h1>
      <p>{t('Course and classroom scheduling for Sabancı University.')}</p>
      <a className="button primary" href="#dashboard">
        {t('Open scheduling workspace')}
      </a>
      <a className="text-link" href="#help">
        {t('Read the guide')}
      </a>
    </section>
  );
}
