import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, type CourseInfo, type SetupStatus, type User } from "./api";
import { canOpenView } from "./features";
import { ChangePasswordPage, CourseList, ForgotPasswordPage, LoginPage, ResetPasswordPage, SetupWizard } from "./components/Screens";
import { AppShell } from "./components/AppShell";
import { EntryTransition } from "./components/EntryTransition";
import { ProfilePanel } from "./components/ProfilePanel";
import type { MessageKey } from "./i18n";
import { useI18n } from "./i18n/I18nProvider";
import { BootStatus } from "./components/BootStatus";
import {
  isProtectedRoute, isPublicRoute, LEARNER_PATHS, locationForRoute, pathForRoute, useLearnerRoute,
  type NavigableLearnerRoute,
} from "./router";
import "./fonts.css";
import "./styles.css";

type AuthView = "loading" | "setup" | "login" | "password" | "ready";
/** index.html 的内联脚本会在主 JS 下载期间提前发出鉴权探测。 */
type BootProbe = Promise<[
  PromiseSettledResult<SetupStatus>,
  PromiseSettledResult<{ user: User }>,
]>;

const FreeMode = lazy(() => import("./components/FreeMode").then((module) => ({ default: module.FreeMode })));
const ContainerShell = lazy(() => import("./components/ContainerShell").then((module) => ({ default: module.ContainerShell })));
const ClassicCoursePage = lazy(() => import("./components/ClassicCoursePage").then((module) => ({ default: module.ClassicCoursePage })));
const ClassicPreviewHost = lazy(() => import("./components/ClassicPreviewHost").then((module) => ({ default: module.ClassicPreviewHost })));

function RouteFallback() {
  const { t } = useI18n();
  return <BootStatus label={t("app.connecting")} />;
}

export default function App() {
  return <CodeQuestApp />;
}

function CodeQuestApp() {
  const { t } = useI18n();
  const { route, navigate } = useLearnerRoute();
  const [view, setView] = useState<AuthView>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [instanceName, setInstanceName] = useState("CodeQuest");
  const [adminUrl, setAdminUrl] = useState("/admin/");
  const [course, setCourse] = useState<CourseInfo | null>(null);
  const [courseLoading, setCourseLoading] = useState(false);
  const [courseError, setCourseError] = useState(false);
  const [readySurface, setReadySurface] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState<MessageKey | null>(null);
  const pendingRoute = useRef<NavigableLearnerRoute | null>(null);
  const knownCourse = useRef<CourseInfo | null>(null);
  const publicRoute = isPublicRoute(route);
  const previewOnly = route.name === "classicPreview";

  const entrySurface = view === "ready" && !publicRoute
    ? route.name === "free"
      ? "free"
      : route.name === "course"
        ? `course:${route.courseId}`
        : route.name === "container" && canOpenView("container")
          ? "container"
          : route.name === "courses"
            ? "courses"
            : null
    : null;
  const surfaceRef = useRef<string | null>(entrySurface);
  surfaceRef.current = entrySurface;
  const previousSurface = useRef<string | null | undefined>(undefined);
  if (previousSurface.current !== entrySurface) {
    previousSurface.current = entrySurface;
    if (readySurface !== null) setReadySurface(null);
  }
  const markContentReady = useCallback(() => {
    const current = surfaceRef.current;
    if (current) setReadySurface(current);
  }, []);

  useEffect(() => {
    if (previewOnly) return;
    let cancelled = false;
    void (async () => {
      // 两个探测互不依赖：优先复用 HTML 内联脚本提前发出的结果，
      // 没有预取时再并行发出，弱网下至少省掉一个 RTT。
      const boot = (window as typeof window & { __cqBoot?: BootProbe }).__cqBoot;
      const [setupResult, meResult] = await (boot ?? Promise.allSettled([api.setupStatus(), api.me()]));
      if (cancelled) return;
      if (setupResult.status === "fulfilled") {
        const setup = setupResult.value;
        if (setup.instance_name) setInstanceName(setup.instance_name);
        setAdminUrl(setup.admin_url || "/admin/");
        if (setup.needs_setup) {
          setView("setup");
          return;
        }
      }
      // 后端不可达时继续尝试会话，最终退到登录页。
      if (meResult.status === "fulfilled") {
        setUser(meResult.value.user);
        setView(meResult.value.user.must_change_password ? "password" : "ready");
      } else {
        setUser(null);
        setView("login");
      }
    })();
    return () => { cancelled = true; };
  }, [previewOnly]);

  useEffect(() => {
    if (view === "loading") return;
    if (view === "setup") {
      if (!publicRoute && route.name !== "setup") navigate({ name: "setup" }, true);
      return;
    }
    if (view === "login") {
      if (publicRoute) return;
      if (route.name !== "login") {
        if (isProtectedRoute(route)) pendingRoute.current = route;
        navigate({ name: "login" }, true);
      } else if (window.location.pathname !== pathForRoute(route)) {
        navigate(route, true);
      }
      return;
    }
    if (view === "password") {
      if (publicRoute || !user) return;
      if (route.name !== "password") {
        if (isProtectedRoute(route)) pendingRoute.current = route;
        navigate({ name: "password" }, true);
      } else if (window.location.pathname !== pathForRoute(route)) {
        navigate(route, true);
      }
      return;
    }
    if (view === "ready" && user && !user.must_change_password) {
      if (route.name === "setup" || route.name === "login" || route.name === "password") {
        navigate({ name: "courses" }, true);
        return;
      }
      if (route.name === "container" && !canOpenView("container")) {
        navigate({ name: "courses" }, true);
        return;
      }
      if (route.name !== "notfound" && `${window.location.pathname}${window.location.search}` !== locationForRoute(route)) {
        navigate(route, true);
      }
    }
  }, [view, route, user, navigate]);

  useEffect(() => { setProfileOpen(false); }, [route]);

  useEffect(() => {
    if (view !== "ready" || route.name !== "course") return;
    let cancelled = false;
    const courseId = route.courseId;
    const info = knownCourse.current?.id === courseId ? knownCourse.current : null;
    knownCourse.current = null;
    setCourse(null);
    setCourseLoading(true);
    setCourseError(false);

    const courseResult = info
      ? Promise.resolve(info)
      : api.courses().then((result) => {
        const match = result.courses.find((item) => item.id === courseId);
        if (!match) throw new Error("Course not found");
        return match;
      });

    void courseResult
      .then((nextCourse) => {
        if (cancelled) return;
        setCourse(nextCourse);
      })
      .catch(() => {
        if (cancelled) return;
        setCourse(null);
        setCourseError(true);
        markContentReady();
      })
      .finally(() => {
        if (!cancelled) setCourseLoading(false);
      });

    return () => { cancelled = true; };
  }, [view, route, user?.id, markContentReady]);

  useEffect(() => {
    let title: string;
    if (route.name === "classicPreview") title = t("classic.loading");
    else if (publicRoute && route.name === "forgot") title = t("forgot.title");
    else if (publicRoute) title = t("reset.title");
    else if (view === "loading") title = t("app.connecting");
    else if (view === "setup") title = t("setup.title");
    else if (view === "login") title = t("login.title");
    else if (view === "password") title = t("password.title");
    else if (route.name === "course") title = courseError ? t("courses.loadFailed") : course?.id === route.courseId ? course.title : t("courses.loading");
    else if (route.name === "free") title = t("free.title");
    else if (route.name === "container") title = t("container.title");
    else if (route.name === "notfound") title = t("routes.notFoundTitle");
    else title = t("courses.heading");
    document.title = `${title} · ${instanceName}`;
    const frame = window.requestAnimationFrame(() => { document.title = `${title} · ${instanceName}`; });
    return () => window.cancelAnimationFrame(frame);
  }, [view, route, course, courseError, instanceName, t]);

  const goToLogin = (notice?: MessageKey) => {
    pendingRoute.current = null;
    setProfileOpen(false);
    setAuthNotice(notice ?? null);
    setUser(null);
    setCourse(null);
    setView("login");
    navigate({ name: "login" }, true);
  };

  const onAuthDone = (next: User | null, nextInstanceName?: string) => {
    if (!next) {
      goToLogin();
      return;
    }
    setAuthNotice(null);
    if (nextInstanceName) setInstanceName(nextInstanceName);
    setUser(next);
    if (next.must_change_password) {
      setView("password");
      return;
    }
    const destination: NavigableLearnerRoute = pendingRoute.current ?? { name: "courses" };
    pendingRoute.current = null;
    setView("ready");
    navigate(destination, true);
  };

  const logout = () => {
    void api.logout().catch(() => undefined);
    goToLogin();
  };

  const openCourse = (info: CourseInfo) => {
    knownCourse.current = info;
    navigate({ name: "course", courseId: info.id });
  };

  const entryReady = entrySurface !== null && readySurface === entrySurface;
  const entryLabel = entrySurface === null ? "" : t("transition.loading", {
    name: entrySurface === "free"
      ? t("free.title")
      : entrySurface === "courses"
        ? t("courses.heading")
        : entrySurface === "container"
          ? t("container.title")
          : course?.title ?? t("transition.course"),
  });

  if (route.name === "classicPreview") {
    return <Suspense fallback={<RouteFallback />}><ClassicPreviewHost /></Suspense>;
  }

  return (
    <AppShell
      appName={instanceName}
      user={user}
      adminUrl={adminUrl}
      editorUrl="/editor/"
      homeHref={view === "ready" ? LEARNER_PATHS.courses : undefined}
      onProfile={view === "ready" && user && !user.must_change_password ? () => setProfileOpen(true) : undefined}
      onLogout={logout}
    >
      {profileOpen && user && (
        <ProfilePanel
          user={user}
          onClose={() => setProfileOpen(false)}
          onUpdated={(nextUser) => setUser(nextUser)}
          onPasswordChanged={() => goToLogin("password.changedNotice")}
        />
      )}
      {route.name === "forgot" && (
        <ForgotPasswordPage setupRequired={view === "setup"} onBack={() => navigate({ name: "login" })} />
      )}
      {route.name === "reset" && (
        <ResetPasswordPage
          token={route.token}
          setupRequired={view === "setup"}
          onBack={() => navigate({ name: "forgot" })}
          onDone={() => goToLogin("reset.success")}
        />
      )}
      {!publicRoute && view === "loading" && <BootStatus label={t("app.connecting")} />}
      {!publicRoute && view === "setup" && <SetupWizard onDone={onAuthDone} />}
      {!publicRoute && view === "login" && (
        <LoginPage onDone={onAuthDone} notice={authNotice ?? undefined} onForgot={() => navigate({ name: "forgot" })} />
      )}
      {!publicRoute && view === "password" && user && (
        <ChangePasswordPage
          user={user}
          onDone={onAuthDone}
          onLoginNotice={() => setAuthNotice("password.changedNotice")}
        />
      )}
      {!publicRoute && view === "ready" && user && (
        <EntryTransition surface={entrySurface} active={view === "ready"} ready={entryReady} label={entryLabel}>
          <>
            {route.name === "courses" && (
              <CourseList
                user={user}
                onOpen={openCourse}
                onFree={() => navigate({ name: "free" })}
                onContainer={() => { if (canOpenView("container")) navigate({ name: "container" }); }}
                onContentReady={markContentReady}
              />
            )}
            {route.name === "free" && (
              <Suspense fallback={<RouteFallback />}>
                <FreeMode onBack={() => navigate({ name: "courses" })} onContentReady={markContentReady} />
              </Suspense>
            )}
            {route.name === "container" && canOpenView("container") && (
              <Suspense fallback={<RouteFallback />}>
                <ContainerShell onBack={() => navigate({ name: "courses" })} onContentReady={markContentReady} />
              </Suspense>
            )}
            {route.name === "course" && courseLoading && (
              <BootStatus label={t("courses.loading")} />
            )}
            {route.name === "course" && courseError && (
              <NotFoundPage title={t("courses.loadFailed")} description={t("routes.notFoundDescription")} onBack={() => navigate({ name: "courses" })} />
            )}
            {route.name === "course" && !courseLoading && !courseError && course?.id === route.courseId && course.kind === "classic" && (
              <Suspense fallback={<RouteFallback />}>
                <ClassicCoursePage
                  course={course}
                  levelId={route.level}
                  onBack={() => navigate({ name: "courses" })}
                  onLevelChange={(levelId) => navigate({ name: "course", courseId: course.id, ...(levelId ? { level: levelId } : {}) })}
                  onContentReady={markContentReady}
                />
              </Suspense>
            )}
            {route.name === "course" && !courseLoading && !courseError && course?.id === route.courseId && course.kind !== "classic" && (
              <NotFoundPage title={t("routes.notFoundTitle")} description={t("routes.notFoundDescription")} onBack={() => navigate({ name: "courses" })} />
            )}
            {route.name === "notfound" && <NotFoundPage title={t("routes.notFoundTitle")} description={t("routes.notFoundDescription")} onBack={() => navigate({ name: "courses" })} />}
          </>
        </EntryTransition>
      )}
    </AppShell>
  );
}

function NotFoundPage({ title, description, onBack }: { title: string; description: string; onBack: () => void }) {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <section className="empty-state" aria-labelledby="not-found-title">
        <h1 id="not-found-title">{title}</h1>
        <p>{description}</p>
        <a className="button button-primary" href={LEARNER_PATHS.courses} onClick={(event) => {
          if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            onBack();
          }
        }}>{t("stage.back")}</a>
      </section>
    </div>
  );
}
