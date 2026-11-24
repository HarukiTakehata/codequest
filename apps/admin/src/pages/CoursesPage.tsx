import { useState } from "react";
import { BookOpen, Check, RefreshCw, Upload, Users } from "lucide-react";
import { useI18n } from "@codequest/i18n";
import { api, type AdminCourse, type AdminUser } from "../api";
import { PackUploadDialog } from "../components/PackUploadDialog";
import { Badge, Button, EmptyState, ErrorState, InlineFieldError, LoadingState, Modal, PageHeader } from "../components/ui";
import { useAsyncData } from "../hooks/useAsyncData";
import { formatBytes, formatDate } from "../lib/format";

export function CoursesPage({ role = "admin" }: { role?: AdminUser["role"] }) {
  const { t, locale } = useI18n();
  const isAdmin = role === "admin";
  const courses = useAsyncData(() => api.courses(), []);
  const classes = useAsyncData(() => api.classes(), [], isAdmin);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [visibilityTarget, setVisibilityTarget] = useState<AdminCourse | null>(null);
  const [visibilityMode, setVisibilityMode] = useState<"all" | "classes">("all");
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [customClass, setCustomClass] = useState("");
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [visibilityError, setVisibilityError] = useState<unknown>(null);
  const rows = courses.data?.courses ?? [];

  const setEnabled = async (course: AdminCourse, enabled: boolean) => {
    setPendingId(course.id);
    setActionError(null);
    try {
      const result = await api.setCourseEnabled(course.id, enabled);
      courses.updateData((current) => current ? {
        ...current,
        courses: current.courses.map((item) => item.id === course.id ? result.course : item),
      } : current);
    } catch (error) {
      setActionError(error);
    } finally {
      setPendingId(null);
    }
  };

  const openVisibility = (course: AdminCourse) => {
    setVisibilityTarget(course);
    setVisibilityMode(course.visible_classes == null ? "all" : "classes");
    setSelectedClasses([...(course.visible_classes ?? [])]);
    setCustomClass("");
    setVisibilityError(null);
  };

  const toggleClass = (name: string) => {
    setSelectedClasses((current) => current.includes(name)
      ? current.filter((item) => item !== name)
      : [...current, name]);
  };

  const addCustomClass = () => {
    const name = customClass.trim();
    if (!name || name.length > 64) return;
    setSelectedClasses((current) => current.includes(name) ? current : [...current, name]);
    setCustomClass("");
  };

  const saveVisibility = async () => {
    if (!visibilityTarget) return;
    setSavingVisibility(true);
    setVisibilityError(null);
    try {
      const result = await api.setCourseVisibility(
        visibilityTarget.id,
        visibilityMode === "all" ? null : selectedClasses,
      );
      courses.updateData((current) => current ? {
        ...current,
        courses: current.courses.map((item) => item.id === result.course.id ? result.course : item),
      } : current);
      setVisibilityTarget(null);
    } catch (error) {
      setVisibilityError(error);
    } finally {
      setSavingVisibility(false);
    }
  };

  const classOptions = [...new Set([
    ...(classes.data?.classes ?? []),
    ...selectedClasses,
  ])].sort((a, b) => a.localeCompare(b, "zh"));

  const visibilityLabel = (course: AdminCourse) => {
    if (course.visible_classes == null) return t("admin.courses.visibilityAll");
    if (course.visible_classes.length === 0) return t("admin.courses.visibilityNone");
    return t("admin.courses.visibilityCount", { count: course.visible_classes.length });
  };

  const onUploaded = (course: AdminCourse) => {
    setActionError(null);
    courses.updateData((current) => current ? {
      ...current,
      courses: [course, ...current.courses.filter((item) => item.id !== course.id)],
    } : current);
  };

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow={t("courses.eyebrow")}
        title={t("admin.nav.courses")}
        description={t("admin.courses.description")}
        actions={<>
          <Button variant="outline" size="small" onClick={courses.reload} disabled={courses.loading}><RefreshCw size={15} />{t("courses.refresh")}</Button>
          <Button size="small" onClick={() => setUploadOpen(true)}><Upload size={15} />{t("admin.courses.upload")}</Button>
        </>}
      />

      <InlineFieldError>{actionError}</InlineFieldError>
      <section className="panel" aria-labelledby="course-list-title">
        <div className="panel-heading">
          <div><p className="eyebrow">{t("admin.courses.listEyebrow")}</p><h2 id="course-list-title">{t("admin.courses.listTitle")}</h2><p>{t("admin.courses.listDescription")}</p></div>
        </div>
        {courses.loading ? <LoadingState label={t("courses.loading")} /> : courses.error ? <ErrorState error={courses.error} onRetry={courses.reload} /> : rows.length === 0 ? (
          <EmptyState title={t("admin.courses.emptyTitle")} description={t("admin.courses.emptyDescription")} />
        ) : (
          <div className="table-wrap">
            <table className="data-table courses-table">
              <thead><tr><th>{t("admin.courses.course")}</th><th>{t("admin.courses.version")}</th><th>{t("admin.courses.status")}</th><th>{t("admin.courses.visibility")}</th><th>{t("admin.courses.updatedAt")}</th><th>{t("admin.courses.actions")}</th></tr></thead>
              <tbody>{rows.map((course) => (
                <tr key={course.id}>
                  <td><strong>{course.title}</strong><small>{course.slug} · {formatBytes(course.bytes, locale)}</small></td>
                  <td>v{course.version}</td>
                  <td><Badge tone={course.enabled ? "success" : "neutral"}>{course.enabled ? t("admin.courses.enabled") : t("admin.courses.disabled")}</Badge></td>
                  <td><div className="course-visibility-cell">
                    <Badge tone={course.visible_classes == null ? "info" : "warning"}>{visibilityLabel(course)}</Badge>
                    {isAdmin && <Button variant="ghost" size="small" data-testid={`course-visibility-${course.id}`} onClick={() => openVisibility(course)}><Users size={14} />{t("admin.courses.setVisibility")}</Button>}
                  </div></td>
                  <td>{formatDate(course.updated_at, locale)}</td>
                  <td><Button variant="outline" size="small" loading={pendingId === course.id} disabled={pendingId !== null} onClick={() => void setEnabled(course, !course.enabled)}>{course.enabled ? t("admin.courses.disable") : t("admin.courses.enable")}</Button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <div className="publishing-note"><span><BookOpen size={17} /></span><p>{t("admin.courses.publishingNote")}</p></div>

      <Modal
        open={Boolean(visibilityTarget)}
        onClose={() => { if (!savingVisibility) setVisibilityTarget(null); }}
        title={t("admin.courses.visibilityTitle")}
        description={visibilityTarget?.title}
        footer={<><Button variant="ghost" onClick={() => setVisibilityTarget(null)} disabled={savingVisibility}>{t("common.cancel")}</Button><Button onClick={() => void saveVisibility()} loading={savingVisibility}><Check size={16} />{t("admin.courses.saveVisibility")}</Button></>}
      >
        <div className="form-stack">
          <label className="visibility-choice">
            <input type="radio" name="course-visibility" checked={visibilityMode === "all"} onChange={() => setVisibilityMode("all")} disabled={savingVisibility} />
            <span><strong>{t("admin.courses.visibilityAll")}</strong><small>{t("admin.courses.visibilityAllHint")}</small></span>
          </label>
          <label className="visibility-choice">
            <input type="radio" name="course-visibility" checked={visibilityMode === "classes"} onChange={() => setVisibilityMode("classes")} disabled={savingVisibility} />
            <span><strong>{t("admin.courses.visibilityClasses")}</strong><small>{t("admin.courses.visibilityClassesHint")}</small></span>
          </label>

          {visibilityMode === "classes" && (
            <>
              {classes.loading ? <p className="field-hint">{t("admin.courses.classesLoading")}</p> : classes.error ? <InlineFieldError>{classes.error}</InlineFieldError> : (
                classOptions.length === 0
                  ? <p className="field-hint">{t("admin.courses.classesEmpty")}</p>
                  : <div className="visibility-class-list" role="group" aria-label={t("admin.courses.classes")}>
                      {classOptions.map((name) => (
                        <label key={name} className="visibility-class-item">
                          <input type="checkbox" checked={selectedClasses.includes(name)} onChange={() => toggleClass(name)} disabled={savingVisibility} />
                          <span>{name}</span>
                        </label>
                      ))}
                    </div>
              )}
              <div className="visibility-custom">
                <input className="field" value={customClass} maxLength={64} onChange={(event) => setCustomClass(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCustomClass(); } }}
                  placeholder={t("admin.courses.addClassPlaceholder")} disabled={savingVisibility} aria-label={t("admin.courses.addClass")} />
                <Button variant="outline" onClick={addCustomClass} disabled={savingVisibility || !customClass.trim()}>{t("admin.courses.addClass")}</Button>
              </div>
              <p className="field-hint">{t("admin.courses.visibilityClassesFootnote")}</p>
            </>
          )}
          <InlineFieldError>{visibilityError}</InlineFieldError>
        </div>
      </Modal>

      <PackUploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} onUploaded={onUploaded} />
    </div>
  );
}
