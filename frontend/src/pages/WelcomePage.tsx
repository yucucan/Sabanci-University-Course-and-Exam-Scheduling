import { t } from '../i18n.ts';

// The welcome page (#login). The sidebar is hidden here (src/core/app.ts).
export default function WelcomePage() {
  return (
    <section className="login">
      <img src="defterdar.svg" alt="" />
      <h1>{t('welcome.welcomeToDefterdar')}</h1>
      <p>{t('welcome.courseAndClassroomSchedulingFor')}</p>
      <a className="button primary" href="#dashboard">
        {t('welcome.openSchedulingWorkspace')}
      </a>
      <a className="text-link" href="#help">
        {t('welcome.readTheGuide')}
      </a>
    </section>
  );
}
