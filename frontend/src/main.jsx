// React entry point. The classic scripts in index.html still draw most pages; React draws the
// pages listed here. frontend/shared.js calls mountSemesters when #semesters opens.
import { createRoot } from 'react-dom/client';
import { StrictMode } from 'react';
import SemestersPage from './semesters/SemestersPage.jsx';
import './semesters/semesters.css';

window.DefterdarReact = {
  mountSemesters(element) {
    createRoot(element).render(
      <StrictMode>
        <SemestersPage />
      </StrictMode>,
    );
  },
};

// This module loads after the classic scripts; draw the page again now that React is here.
if (location.hash.split('/')[0] === '#semesters') window.DefterdarShared?.rerender();
