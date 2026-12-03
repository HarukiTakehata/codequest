import { useCallback, useEffect, useState } from "react";

export type LearnerRoute =
  | { name: "setup" }
  | { name: "login" }
  | { name: "forgot" }
  | { name: "reset"; token?: string }
  | { name: "password" }
  | { name: "courses" }
  | { name: "course"; courseId: string; level?: string }
  | { name: "free" }
  | { name: "container" }
  | { name: "classicPreview" }
  | { name: "rpgjsPreview" }
  | { name: "notfound" };

export type NavigableLearnerRoute = Exclude<LearnerRoute, { name: "notfound" }>;

export const LEARNER_PATHS = {
  setup: "/setup",
  login: "/login",
  forgot: "/forgot",
  reset: "/reset",
  password: "/password",
  courses: "/courses",
  free: "/free",
  container: "/container",
  classicPreview: "/preview/classic",
  rpgjsPreview: "/preview/rpgjs",
} as const;

export function coursePath(courseId: string): string {
  return `${LEARNER_PATHS.courses}/${encodeURIComponent(courseId)}`;
}

export function routeFromPath(pathname: string, search = ""): LearnerRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/" || path === LEARNER_PATHS.courses) return { name: "courses" };
  if (path === LEARNER_PATHS.setup) return { name: "setup" };
  if (path === LEARNER_PATHS.login) return { name: "login" };
  if (path === LEARNER_PATHS.forgot) return { name: "forgot" };
  if (path === LEARNER_PATHS.reset) {
    const token = new URLSearchParams(search).get("token")?.trim() || undefined;
    return token && token.length <= 512 ? { name: "reset", token } : { name: "reset" };
  }
  if (path === LEARNER_PATHS.password) return { name: "password" };
  if (path === LEARNER_PATHS.free) return { name: "free" };
  if (path === LEARNER_PATHS.container) return { name: "container" };
  if (path === LEARNER_PATHS.classicPreview) return { name: "classicPreview" };
  if (path === LEARNER_PATHS.rpgjsPreview) return { name: "rpgjsPreview" };

  const course = /^\/courses\/([^/]+)$/.exec(path)?.[1];
  if (course) {
    try {
      const courseId = decodeURIComponent(course);
      if (courseId && !courseId.includes("/")) {
        const params = new URLSearchParams(search);
        const level = params.get("level")?.trim() || undefined;
        return level ? { name: "course", courseId, level } : { name: "course", courseId };
      }
    } catch {
      // Malformed percent-encoding is an unknown learner route.
    }
  }
  return { name: "notfound" };
}

export function searchForRoute(route: NavigableLearnerRoute): string {
  if (route.name === "reset" && route.token) {
    return `?token=${encodeURIComponent(route.token)}`;
  }
  if (route.name !== "course" || !route.level) return "";
  const params = new URLSearchParams();
  params.set("level", route.level);
  return `?${params.toString()}`;
}

export function locationForRoute(route: NavigableLearnerRoute): string {
  return `${pathForRoute(route)}${searchForRoute(route)}`;
}

export function pathForRoute(route: NavigableLearnerRoute): string {
  switch (route.name) {
    case "setup": return LEARNER_PATHS.setup;
    case "login": return LEARNER_PATHS.login;
    case "forgot": return LEARNER_PATHS.forgot;
    case "reset": return LEARNER_PATHS.reset;
    case "password": return LEARNER_PATHS.password;
    case "courses": return LEARNER_PATHS.courses;
    case "course": return coursePath(route.courseId);
    case "free": return LEARNER_PATHS.free;
    case "container": return LEARNER_PATHS.container;
    case "classicPreview": return LEARNER_PATHS.classicPreview;
    case "rpgjsPreview": return LEARNER_PATHS.rpgjsPreview;
  }
}

/** Recovery pages and the editor-only previews stay reachable without a session. */
export function isPublicRoute(route: LearnerRoute): route is Extract<LearnerRoute, { name: "forgot" | "reset" | "classicPreview" | "rpgjsPreview" }> {
  return route.name === "forgot" || route.name === "reset" || route.name === "classicPreview" || route.name === "rpgjsPreview";
}

export function isProtectedRoute(route: LearnerRoute): route is Extract<LearnerRoute, { name: "courses" | "course" | "free" | "container" }> {
  return route.name === "courses" || route.name === "course" || route.name === "free" || route.name === "container";
}

export function useLearnerRoute() {
  const [route, setRoute] = useState<LearnerRoute>(() => routeFromPath(window.location.pathname, window.location.search));

  useEffect(() => {
    const onPopState = () => setRoute(routeFromPath(window.location.pathname, window.location.search));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((next: NavigableLearnerRoute, replace = false) => {
    const location = locationForRoute(next);
    if (`${window.location.pathname}${window.location.search}` !== location) {
      window.history[replace ? "replaceState" : "pushState"](null, "", location);
    }
    setRoute(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  return { route, navigate };
}
