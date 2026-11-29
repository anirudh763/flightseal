import React from 'react';
import { FeedbackDialog, FooterLinks, InstallGuide } from './pwa-ui.jsx';
import { routeHash } from './routes.mjs';

// Front door (EXPERIENCE.md "Release layout, locked"): identity, one factual line, Seal files, Verify files, Try a sample.
// Nothing here changes on a timer. Plain hash links keep Back/Forward and the route focus rule.
export function SkipLink({ targetId = 'main' }) {
  return <a className="skip-link" href={`#${targetId}`} onClick={(event) => { event.preventDefault(); document.getElementById(targetId)?.focus(); }}>Skip to content</a>;
}

export function FrontDoor({ notice, sampleHref, installKind, onInstall, onFeedback, installOpen, onInstallClose, feedbackOpen, onFeedbackClose, route }) {
  return <div className="landing-page front-door">
    <SkipLink />
    <main id="main" className="landing-main front-door-main" tabIndex="-1">
      {notice}
      <section className="front-door-hero" aria-labelledby="page-landing">
        <div className="front-door-identity"><span className="brand-mark" aria-hidden="true">H</span><h1 id="page-landing" tabIndex="-1">HashWing</h1></div>
        <p className="front-door-value">Seal files on this device and let your client check them.</p>
        <div className="front-door-actions">
          <div className="front-door-action"><a className="button primary" href={routeHash('protect')} aria-describedby="front-door-seal-for">Seal files</a><p id="front-door-seal-for" className="front-door-for">For the person sending files</p></div>
          <div className="front-door-action"><a className="button secondary" href={routeHash('verify')} aria-describedby="front-door-verify-for">Verify files</a><p id="front-door-verify-for" className="front-door-for">For the person receiving them</p></div>
          <a className="front-door-sample" href={sampleHref}>Try a sample</a>
        </div>
        <p className="front-door-note">Files stay on this device. No account needed. <a href={routeHash('guide')}>How checking works</a></p>
      </section>
    </main>
    <FooterLinks onFeedback={onFeedback} onInstall={onInstall}>
      <a href="https://github.com/anirudh763/flightseal" target="_blank" rel="noreferrer">Source</a>
    </FooterLinks>
    <InstallGuide open={installOpen} onClose={onInstallClose} ios={installKind === 'ios'} />
    <FeedbackDialog open={feedbackOpen} onClose={onFeedbackClose} route={route} />
  </div>;
}
