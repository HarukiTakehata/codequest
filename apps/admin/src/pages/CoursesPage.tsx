import { useState } from "react";
import { BookOpen, RefreshCw, Upload } from "lucide-react";
import { useI18n } from "@codequest/i18n";
import { api, type AdminCourse } from "../api";
import { PackUploadDialog } from "../components/PackUploadDialog";
import { Badge, Button, EmptyState, ErrorState, InlineFieldError, LoadingState, PageHeader } from "../components/ui";
import { useAsyncData } from "../hooks/useAsyncData";
import { formatBytes, formatDate } from "../lib/format";

export function CoursesPage() {
  const { t, locale } = useI18n();
  const courses = useAsyncData(() => api.courses(), []);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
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
              <thead><tr><th>{t("admin.courses.course")}</th><th>{t("admin.courses.version")}</th><th>{t("admin.courses.status")}</th><th>{t("admin.courses.updatedAt")}</th><th>{t("admin.courses.actions")}</th></tr></thead>
              <tbody>{rows.map((course) => (
                <tr key={course.id}>
                  <td><strong>{course.title}</strong><small>{course.slug} · {formatBytes(course.bytes, locale)}</small></td>
                  <td>v{course.version}</td>
                  <td><Badge tone={course.enabled ? "success" : "neutral"}>{course.enabled ? t("admin.courses.enabled") : t("admin.courses.disabled")}</Badge></td>
                  <td>{formatDate(course.updated_at, locale)}</td>
                  <td><Button variant="outline" size="small" loading={pendingId === course.id} disabled={pendingId !== null} onClick={() => void setEnabled(course, !course.enabled)}>{course.enabled ? t("admin.courses.disable") : t("admin.courses.enable")}</Button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <div className="publishing-note"><span><BookOpen size={17} /></span><p>{t("admin.courses.publishingNote")}</p></div>
      <PackUploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} onUploaded={onUploaded} />
    </div>
  );
}
