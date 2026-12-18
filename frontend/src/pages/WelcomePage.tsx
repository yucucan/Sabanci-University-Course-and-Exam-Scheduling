import { t } from '../i18n.ts';

// The welcome page (#login). The sidebar is hidden here (src/core/app.ts).
export default function WelcomePage() {
  return (
    <section className="login">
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
