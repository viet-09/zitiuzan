// js/app.js — application bootstrap
// Loads lesson data, wires the header/nav controls, and starts the hash router.

import { setLessons, setTutorContext } from './store.js';
import { mountPet } from './pet.js?v=104';
import { ifStillHere, initRouter, navigate } from './router.js';
import { initFuriganaToggle } from './furigana.js';
import { openAppSettings as openSettings } from './settings-dialog.js';
import { renderDashboard, renderCurriculum } from './dashboard.js';
import { lazyRoute } from './route-loader.js';
import { ensureLessonContent } from './book-content.js?v=104';
import { accountRoute, mountPreviewBar } from './auth-gate.js';
import { clearExamSession, isSessionResumable, readExamSession, setExamSessionOwner } from './exam-session.js';
import { installStudyFeatures } from './feature-runtime.js';
import { installAppHealth } from './app-health.js';
import { FEEDBACK_WAITING_KEY, paintBell } from './release-notes.js';
import { installLearningFeatures } from './learning-features.js';
import {
    markProfilePromptSeen,
    getProfile,
    renderAvatar,
    PROFILE_UPDATED_EVENT,
} from './profile.js';
import { openSignInGate } from './auth.js';
import { isPreview, PREVIEW_CHANGED_EVENT, resumeChosenPreview } from './preview-mode.js';
import { claimUserScopedStorage, clearUserScopedStorage, resumeRecordingsPurge, STORAGE_CLEARED_EVENT, STORAGE_OWNER_KEY } from './account-storage.js';
import { onAuthChange, ready as supabaseReady, currentUser } from './supabase.js';
import { flushQueues, maybeMigrateLocalData, maybeSeedProfileFromGoogle, pullFromCloud, refreshStreakStatus, syncProfile, syncReviewRemote } from './sync.js';
import { currentStreakView, installStreakRefresh } from './streak-view.js';
import { STREAK_UPDATED_EVENT } from './streak.js';
import { REVIEW_RECORDED_EVENT, learningState } from './learning-state.js';
import { REVIEW_KEY_MIGRATIONS } from './review-migrations.js';
import { mountAppViewportFit } from './viewport-fit.js?v=104';
import { installStudyStateSync, redrawIfIdle } from './study-state-sync.js';

// Routes past the first screen load their code on first visit (js/route-loader.js);
// sw.js still precaches every one of them, so they open offline after one visit.
// In preview, account routes show a sign-in page and never load (js/auth-gate.js).
// The exam module keeps the in-progress exam in memory; until it has loaded there
// is nothing in memory to reset, only the tab's saved session.
let examModule = null;
const loadExam = () => import('./exam.js').then((loaded) => (examModule = loaded));
const loadSessionPage = () => import('./session-page.js');
// On a first visit the lesson's book category downloads alongside the lesson
// module, and the page paints once both are in.
const lessonRoute = lazyRoute(() => import('./lesson.js'), 'renderLesson', { ready: (id) => ensureLessonContent(id) });
const renderLesson = lessonRoute;
// A lesson is the most likely next screen: fetch its module once the first one is up.
window.addEventListener('load', () => {
    const idle = window.requestIdleCallback || ((callback) => window.setTimeout(callback, 1500));
    idle(() => { lessonRoute.preload(); });
}, { once: true });
const renderTutor = accountRoute('tutor', lazyRoute(() => import('./tutor.js'), 'renderTutor', { skeleton: 'chat' }));
const renderVoice = accountRoute('voice', lazyRoute(() => import('./voice.js'), 'renderVoice', { skeleton: 'chat' }));
const renderLeaderboard = accountRoute('leaderboard', lazyRoute(() => import('./leaderboard.js'), 'renderLeaderboard', { skeleton: 'list' }));
const examPage = lazyRoute(loadExam, 'renderExam');
const examDrill = lazyRoute(() => import('./exam-drill.js'), 'renderExamDrill');
const renderExam = accountRoute('exam', (root, section, type) => (section === 'drill' ? examDrill(root, type) : examPage(root)));
// v59: in preview the profile is the sign-in page with this tab's achievements under it.
const profilePreview = lazyRoute(() => import('./profile-page.js'), 'renderPreviewProfile');
const profileAccount = accountRoute('profile', lazyRoute(() => import('./profile-page.js'), 'renderProfilePage'));
const renderProfilePage = (root, ...args) => (isPreview() ? profilePreview(root, ...args) : profileAccount(root, ...args));
const renderReview = accountRoute('review', lazyRoute(() => import('./review.js'), 'renderReview', { skeleton: 'list' }));
const renderStudySession = accountRoute('session', lazyRoute(loadSessionPage, 'renderStudySession'));
const renderPlacement = lazyRoute(loadSessionPage, 'renderPlacement');
const renderStatsPage = accountRoute('stats', lazyRoute(() => import('./stats-page.js'), 'renderStatsPage'));
const renderNotebook = accountRoute('mistakes', lazyRoute(() => import('./notebook-page.js'), 'renderNotebook', { skeleton: 'list' }));
// v54: kanji drills. Open in preview too, like a lesson: answers go to the preview's
// in-memory records (js/preview-mode.js) and are gone with the tab.
const renderKanjiDrills = lazyRoute(() => import('./kanji-drills.js'), 'renderKanjiDrills', { skeleton: 'list' });
// v55: grammar drills, open in preview the same way.
const renderGrammarDrills = lazyRoute(() => import('./grammar-drills.js'), 'renderGrammarDrills', { skeleton: 'list' });
// v56: vocabulary drills (listen, type, meaning, reading, cloze), open in preview the same way.
const renderVocabDrills = lazyRoute(() => import('./vocab-drills.js'), 'renderVocabDrills', { skeleton: 'list' });
function resetExamAccount() {
    if (examModule) examModule.resetExamAccount();
    else clearExamSession();
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((error) => {
            console.warn('[pwa] service worker registration failed:', error);
        });
    }, { once: true });
}

function setCurrentDate() {
    const el = document.getElementById('current-date');
    if (!el) return;
    try {
        const formatted = new Date().toLocaleDateString('vi-VN', {
            day: '2-digit',
            month: 'long',
            year: 'numeric',
        });
        el.textContent = formatted.toUpperCase();
    } catch (err) {
        // Non-fatal: leave the date blank if Intl/date formatting fails.
    }
}

function wireSettingsButton() {
    const btn = document.getElementById('btn-settings');
    if (!btn) return;
    btn.addEventListener('click', () => {
        openSettings();
    });
}

/** The masthead bell, and "Báo câu này" under an explanation (js/answer-explanation.js). */
function wireNotices() {
    paintBell();
    document.addEventListener('click', (event) => {
        const trigger = event.target.closest?.('#btn-notices, [data-report]');
        if (!trigger) return;
        const report = trigger.dataset.report ? `Câu ${trigger.dataset.report}: đề hoặc đáp án có vẻ sai.` : '';
        import('./notices.js').then(ifStillHere(({ openNotices }) => openNotices({ trigger, report })))
            .catch((error) => console.warn('[notices] could not open:', error?.message || error));
    });
}

function wireBottomNav() {
    const buttons = document.querySelectorAll('.bottom-nav .nav-btn');
    buttons.forEach((btn) => {
        btn.addEventListener('click', () => {
            const route = btn.getAttribute('data-route');
            if (route === 'dashboard') navigate('#/');
            else if (route === 'curriculum') navigate('#/curriculum');
            else if (route === 'review') navigate('#/review');
            else if (route === 'tutor') {
                setTutorContext(null);
                navigate('#/tutor');
            }
            else if (route === 'voice') navigate('#/voice');
            else if (route === 'leaderboard') navigate('#/leaderboard');
            else if (route === 'exam') navigate('#/exam');
        });
    });
}

function wireAccountButton() {
    const btn = document.getElementById('btn-account');
    if (!btn) return;
    const paint = () => { btn.innerHTML = renderAvatar(getProfile(), { decorative: true }); };
    btn.addEventListener('click', () => navigate('#/profile'));
    window.addEventListener(PROFILE_UPDATED_EVENT, paint);
    paint();
}

/** Number keys pick an answer (or grade a recall card) on the review, session and placement screens. */
function wireAnswerKeys() {
    document.addEventListener('keydown', (event) => {
        const screen = document.querySelector('#app:not([inert]) .review-session');
        if (!screen || event.ctrlKey || event.metaKey || event.altKey
            || event.target.closest?.('input, textarea, select, [contenteditable], [role="dialog"]')) return;
        // A held Enter would run through the questions, answering each one.
        if (event.repeat) {
            if (event.key === 'Enter') event.preventDefault();
            return;
        }
        if (!/^[1-9]$/.test(event.key)) return;
        screen.querySelectorAll('.review-question .quiz-option, [data-session-card]')[Number(event.key) - 1]?.click();
    });
}

/** Mounted once, globally — a small always-on corner companion rather than
 * a per-route dashboard card (js/dashboard.js no longer manages this). */
let petController = null;
function wirePetWidget() {
    // The same streak as the dashboard and profile (js/streak-view.js).
    petController = mountPet('#pet-widget-mount', { streak: currentStreakView().value });
    // Cleared data and a visitor's preview too: the pet is then no longer the last learner's.
    for (const type of [STREAK_UPDATED_EVENT, STORAGE_CLEARED_EVENT, PREVIEW_CHANGED_EVENT]) {
        window.addEventListener(type, () => petController?.update({ streak: currentStreakView().value }));
    }
}

function wireReviewSync() {
    window.addEventListener(REVIEW_RECORDED_EVENT, async (event) => {
        const review = event.detail?.review;
        const owner = localStorage.getItem(STORAGE_OWNER_KEY);
        if (!review || !owner) return;
        const user = await currentUser();
        if (user?.id !== owner || localStorage.getItem(STORAGE_OWNER_KEY) !== owner) return;
        try {
            await syncReviewRemote(review, user.id);
        } catch (error) {
            console.warn('[sync] review queued for retry:', error?.message || error);
        }
    });
}

async function loadLessons() {
    try {
        const res = await fetch('data/lessons.json');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setLessons(data);
    } catch (err) {
        console.error('Không thể nạp data/lessons.json:', err);
        setLessons(null);
    }
}

// The ~2.3 MB book payload (lesson bodies + classification + images +
// Vietnamese explanations) is NOT loaded at boot. js/book-content.js fetches
// one category at a time, on demand: a lesson visit pulls that lesson's
// category, and the curriculum search pulls everything the first time the
// learner focuses the field. Boot only needs lessons.json (55 KB) for the
// lesson list and titles.

async function bootstrap() {
    // A reload in a tab that chose "Xem thử" is in preview before anything reads or paints.
    if (resumeChosenPreview()) mountPreviewBar();
    // Records graded against answer keys the source verification corrected are re-pointed or
    // retired before anything reads them; pullFromCloud repeats this for records from the cloud.
    learningState.migrateAnswerKeys(REVIEW_KEY_MIGRATIONS);
    registerServiceWorker();
    setCurrentDate();
    initFuriganaToggle();
    wireSettingsButton();
    wireNotices();
    wireBottomNav();
    wireAccountButton();
    wirePetWidget();
    wireReviewSync();
    installStreakRefresh(refreshStreakStatus);
    installStudyStateSync();
    // A signed-out learner's recordings that the sign-out's reload did not finish deleting.
    resumeRecordingsPurge();
    wireAnswerKeys();
    installStudyFeatures();
    installAppHealth();
    installLearningFeatures();

    // Auth sync — pull config, enforce the mandatory sign-in gate, listen
    // for sign-in, migrate legacy localStorage once, then pull cloud state
    // into the in-memory store.
    setTimeout(async () => {
        const sb = await supabaseReady();
        const user = sb ? await currentUser() : null;

        if (user) {
            // The in-tab account check below starts empty after the sign-in
            // redirect, so a session that expired while the app was closed
            // would hand the previous learner's local data (and its sync) to
            // whoever signs in next. The stored owner catches that case.
            const switched = claimUserScopedStorage(user.id);
            if (switched) resetExamAccount();
            setExamSessionOwner(user.id);
            // A cold exam route can mount before the SDK identifies its owner.
            if (switched || (location.hash === '#/exam' && isSessionResumable(readExamSession())
                && document.querySelector('.exam-picker-head'))) navigate(location.hash || '#/');
            markProfilePromptSeen();
            if (Number(localStorage.getItem(FEEDBACK_WAITING_KEY)) > 0) {
                import('./notices.js').then(({ checkReplies }) => checkReplies(), () => { /* offline: asked at the next start */ });
            }
        } else {
            setExamSessionOwner('');
            // Preview resumed at boot needs no gate (openSignInGate would show the save nudge).
            if (!isPreview()) openSignInGate();
            // The sign-in can still come through: Google's redirect slower than currentUser()
            // waits for, or another tab. The app then starts again as that learner.
            if (sb) void onAuthChange((late) => { if (late) location.reload(); });
            return;
        }

        if (!sb) return;

        // supabase-js re-emits SIGNED_IN / TOKEN_REFRESHED every time the tab
        // regains focus and whenever the access token rotates. Everything below
        // is idempotent, so replaying it for an account already synced buys
        // nothing and costs a full route re-render — which is what made pages
        // like the leaderboard blink back to their loading state at random.
        let syncedUserId = null;
        // Push this learner's offline queues, then refresh from the server.
        // Queues go FIRST: pullFromCloud rewrites the local progress
        // projection from the server, so pushing after the pull meant a
        // lesson completed while offline vanished until the next sign-in.
        const syncAccount = async (userId) => {
            await flushQueues(userId);
            if (syncedUserId !== userId) return;
            await pullFromCloud(userId);
            if (syncedUserId !== userId) return;
            petController?.update({ streak: currentStreakView().value });
        };
        onAuthChange(async (authedUser) => {
            if (!authedUser) {
                // The session really ended without the learner clicking Sign
                // Out — a revoked or rejected refresh token, a sign-out in
                // another tab. (A refresh that failed only because the device
                // is offline keeps the session: js/supabase.js never reports
                // that as a sign-out.) Whatever was on screen belonged to the
                // account that just went away, so it is cleared here: the next
                // person to sign in on this device must not read the previous
                // learner's AI history and voice transcripts. The offline
                // queues stay — every entry names its owner and only syncs for
                // them — so work not yet synced is not lost when that learner
                // signs back in.
                clearUserScopedStorage(localStorage, { keepQueues: true });
                syncedUserId = null;
                resetExamAccount();
                navigate('#/');
                openSignInGate();
                // A signed-out tab must not offer the previous account's
                // in-progress exam to whoever signs in next.
                setExamSessionOwner('');
                return;
            }
            if (syncedUserId === authedUser.id) return;
            // A different account than the one this tab was showing. The
            // previous account's local data must not follow them over.
            const switchedAccount = claimUserScopedStorage(authedUser.id);
            syncedUserId = authedUser.id;
            if (switchedAccount) resetExamAccount();
            setExamSessionOwner(authedUser.id);
            if (switchedAccount) navigate(location.hash || '#/');
            markProfilePromptSeen();
            // The one-time carry-over of pre-account data is idempotent per
            // key and must never stand in the way of the sync below.
            try {
                const migrated = await maybeMigrateLocalData(authedUser.id);
                if (migrated) console.info('[sync] local data carried over to the account');
            } catch (err) {
                console.warn('[sync] legacy migration deferred:', err);
            }
            try {
                if (syncedUserId !== authedUser.id) return;
                await maybeSeedProfileFromGoogle(authedUser);
                if (syncedUserId !== authedUser.id) return;
                await syncAccount(authedUser.id);
            } catch (err) {
                console.warn('[sync] bootstrap sync failed:', err);
            }
            // Keep a lesson, exam, chat or in-progress session intact on a slow pull.
            if (syncedUserId !== authedUser.id) return;
            // Drawn again only while the learner isn't typing or in a dialog
            // (redrawIfIdle), so a slow pull never wipes a half-typed search.
            await redrawIfIdle({
                when: (route) => Boolean(
                    // A dashboard shown for an unknown hash: its first-run card waited for this pull.
                    document.getElementById('learning-hub')
                    || (route === '#/review' && document.querySelector('.review-session--empty'))
                    || (route === '#/mistakes' && document.querySelector('.notebook'))
                    || (route === '#/session' && document.querySelector('[data-session-start]'))),
            });
        });

        // Back online: send what was queued while offline, then refresh.
        window.addEventListener('online', async () => {
            const userId = syncedUserId;
            if (!userId) return;
            try {
                await syncAccount(userId);
            } catch (err) {
                console.warn('[sync] reconnect sync failed:', err);
            }
            if (syncedUserId === userId) await redrawIfIdle();
        });

        // Keep the leaderboard's display name/avatar current whenever the
        // profile dialog is saved while signed in — photos included, so the
        // avatar follows the account (see syncProfile in js/sync.js).
        window.addEventListener(PROFILE_UPDATED_EVENT, async (event) => {
            const { change } = event.detail;
            if (!Object.keys(change).length) return;
            const authedUser = await currentUser();
            if (!authedUser) return;
            try {
                await syncProfile(authedUser.id, change);
            } catch (err) {
                console.warn('[app] profile sync failed:', err);
            }
        });
    }, 0);

    // Render the dashboard as soon as the tiny curriculum index is ready.
    // The multi-megabyte book payload enriches search and lesson bodies in the
    // background, then refreshes the active route once without blocking FCP.
    await loadLessons();

    const rootEl = document.getElementById('app');
    mountAppViewportFit(rootEl);
    initRouter(
        {
            dashboard: renderDashboard,
            curriculum: renderCurriculum,
            lesson: renderLesson,
            tutor: renderTutor,
            voice: renderVoice,
            leaderboard: renderLeaderboard,
            exam: renderExam,
            profile: renderProfilePage,
            review: renderReview,
            session: renderStudySession,
            placement: renderPlacement,
            stats: renderStatsPage,
            mistakes: renderNotebook,
            kanji: renderKanjiDrills,
            grammar: renderGrammarDrills,
            vocab: renderVocabDrills,
        },
        rootEl
    );
}

document.addEventListener('DOMContentLoaded', bootstrap);
