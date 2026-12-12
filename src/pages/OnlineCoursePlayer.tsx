import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Download,
  FileText,
  Lock,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useAssignedCourses } from '../hooks/useAssignedCourses';
import { useData } from '../hooks/useData';
import { useTranslation } from '../hooks/useTranslation';
import { subscribeCourseLessons } from '../lib/course-lessons';
import {
  fetchCourseProgress,
  fetchLessonProgress,
  saveLessonProgress,
} from '../lib/course-progress';
import { CourseVideoPlayer } from '../commerce/CourseVideoPlayer';
import { courseDownloadFiles } from '../commerce/course-files';
import type { OnlineCourseLesson } from '../commerce/types';
import '../commerce/commerce.css';

function formatDuration(seconds?: number): string {
  if (!seconds) return '—';
  const minutes = Math.floor(seconds / 60);
  const remaining = Math.round(seconds % 60);
  return `${minutes}:${remaining.toString().padStart(2, '0')}`;
}

const VISIBLE_LESSONS = 5;

const OnlineCoursePlayerPage: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const { t } = useTranslation();
  const { user } = useAuth();
  const { onlineVideoCourses, loading } = useData();
  const { assignedCourseIds, loading: assignmentLoading } = useAssignedCourses(user?.uid ?? null);
  const [owns, setOwns] = useState<boolean | null>(null);
  const [lessons, setLessons] = useState<OnlineCourseLesson[]>([]);
  const [activeLessonId, setActiveLessonId] = useState<string | null>(null);
  const [completedLessonIds, setCompletedLessonIds] = useState<string[]>([]);
  const [startAtSeconds, setStartAtSeconds] = useState(0);
  const [progressError, setProgressError] = useState<string | null>(null);
  const lastSavedAt = useRef(0);
  const lessonListRef = useRef<HTMLUListElement>(null);

  const course = onlineVideoCourses.find((c) => c.id === courseId);

  useEffect(() => {
    if (!user || !courseId) {
      setOwns(false);
      return;
    }
    if (assignmentLoading) {
      setOwns(null);
      return;
    }
    setOwns(assignedCourseIds.includes(courseId));
  }, [user, courseId, assignedCourseIds, assignmentLoading]);

  useEffect(() => {
    if (!course || !owns) return;
    return subscribeCourseLessons(course, setLessons, () => {
      setProgressError('Some lesson details could not be refreshed.');
    });
  }, [course, owns]);

  useEffect(() => {
    if (!user || !courseId || !owns || lessons.length === 0) return;
    fetchCourseProgress(user.uid, courseId)
      .then((progress) => {
        setCompletedLessonIds(progress?.completedLessonIds ?? []);
        setActiveLessonId((current) => current ?? progress?.lastLessonId ?? lessons[0].id);
      })
      .catch(() => setActiveLessonId((current) => current ?? lessons[0].id));
  }, [user, courseId, owns, lessons]);

  useEffect(() => {
    if (!user || !courseId || !activeLessonId) return;
    fetchLessonProgress(user.uid, courseId, activeLessonId)
      .then((progress) => setStartAtSeconds(progress?.currentTimeSeconds ?? 0))
      .catch(() => setStartAtSeconds(0));
    lastSavedAt.current = 0;
  }, [user, courseId, activeLessonId]);

  // Show at most VISIBLE_LESSONS rows; the rest scroll inside the list.
  useLayoutEffect(() => {
    const list = lessonListRef.current;
    if (!list) return;
    const fit = () => {
      const last = list.children[VISIBLE_LESSONS - 1] as HTMLElement | undefined;
      list.style.maxHeight =
        list.children.length > VISIBLE_LESSONS && last
          ? `${last.offsetTop + last.offsetHeight}px`
          : '';
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [lessons, owns, loading]);

  // Keep the active lesson visible inside the scrolling list (without scrolling the page).
  useEffect(() => {
    const list = lessonListRef.current;
    const item = list?.querySelector<HTMLElement>('button.is-active')?.parentElement;
    if (!list || !item) return;
    if (item.offsetTop < list.scrollTop) {
      list.scrollTop = item.offsetTop;
    } else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
    }
  }, [activeLessonId, lessons]);

  if (loading || owns === null) {
    return (
      <main className="container section commerce-page">
        <p style={{ color: 'var(--text-secondary)' }}>{t.common.loading}</p>
      </main>
    );
  }

  if (!course) {
    return (
      <main className="container section commerce-page">
        <p>{t.commerce.courseNotFound}</p>
        <Link to="/dashboard" className="button button-secondary">{t.commerce.backToDashboard}</Link>
      </main>
    );
  }

  if (!owns) {
    return (
      <main className="container section commerce-page">
        <div className="commerce-locked">
          <Lock size={40} />
          <h2>{t.commerce.accessLocked}</h2>
          <p>{t.commerce.accessLockedDesc}</p>
          <Link to="/shop" className="button button-primary">{t.common.shop}</Link>
        </div>
      </main>
    );
  }

  const active = lessons.find((l) => l.id === activeLessonId) ?? lessons[0];
  const activeIndex = active ? lessons.findIndex((lesson) => lesson.id === active.id) : -1;
  const downloadFiles = courseDownloadFiles(course);
  const downloads = downloadFiles.length > 0 && (
    <div className="commerce-player-files">
      <h3>{t.dashboard.files}</h3>
      <ul className="commerce-player-downloads">
        {downloadFiles.map((file) => (
          <li key={file.id}>
            <a href={file.url} target="_blank" rel="noopener noreferrer" title={file.name}>
              <FileText size={16} />
              <span>{file.name || t.commerce.downloadMaterial}</span>
              <Download size={16} />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
  const percentage = lessons.length
    ? Math.min(100, Math.round((completedLessonIds.length / lessons.length) * 100))
    : 0;

  const persistProgress = async (
    currentTimeSeconds: number,
    durationSeconds: number,
    completed = false,
  ) => {
    if (!user || !courseId || !active) return;
    try {
      await saveLessonProgress({
        uid: user.uid,
        courseId,
        lessonId: active.id,
        currentTimeSeconds,
        durationSeconds: durationSeconds || active.durationSeconds || 0,
        totalLessons: lessons.length,
        completed,
      });
      if (completed) {
        setCompletedLessonIds((current) => current.includes(active.id) ? current : [...current, active.id]);
      }
      setProgressError(null);
    } catch {
      setProgressError('Progress could not be saved. Please check your connection.');
    }
  };

  return (
    <main className="commerce-player-page">
      <div className="commerce-player-top">
        <Link to="/dashboard" className="commerce-back">
          <ArrowLeft size={16} /> {t.commerce.backToDashboard}
        </Link>
        <div>
          <h1>{course.title}</h1>
          <div className="commerce-course-progress">
            <span>{t.commerce.percentComplete.replace('{percent}', String(percentage))}</span>
            <div><i style={{ width: `${percentage}%` }} /></div>
          </div>
        </div>
      </div>

      <div className="commerce-player-layout">
        <section className="commerce-player-stage">
          {active && (
            <>
              <CourseVideoPlayer
                lesson={active}
                startAtSeconds={startAtSeconds}
                onProgress={(currentTime, duration) => {
                  const now = Date.now();
                  const nearlyFinished = duration > 0
                    && currentTime / duration >= 0.9
                    && !completedLessonIds.includes(active.id);
                  if (nearlyFinished || now - lastSavedAt.current >= 10_000) {
                    lastSavedAt.current = now;
                    void persistProgress(currentTime, duration, nearlyFinished);
                  }
                }}
                onEnded={() => void persistProgress(
                  active.durationSeconds ?? 0,
                  active.durationSeconds ?? 0,
                  true,
                )}
              />
              <div className="commerce-lesson-detail">
                <div className="commerce-lesson-head">
                  <div>
                    <h2>{active.title}</h2>
                    <span className="commerce-lesson-duration">
                      <Clock size={14} /> {formatDuration(active.durationSeconds)}
                    </span>
                  </div>
                  <div className="commerce-player-actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={activeIndex <= 0}
                      onClick={() => setActiveLessonId(lessons[activeIndex - 1]?.id)}
                    >
                      <ChevronLeft size={16} /> {t.commerce.previousLesson}
                    </button>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={completedLessonIds.includes(active.id)}
                      onClick={() => void persistProgress(
                        active.durationSeconds ?? 0,
                        active.durationSeconds ?? 0,
                        true,
                      )}
                    >
                      <CheckCircle size={16} /> {t.commerce.markComplete}
                    </button>
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={activeIndex < 0 || activeIndex >= lessons.length - 1}
                      onClick={() => setActiveLessonId(lessons[activeIndex + 1]?.id)}
                    >
                      {t.commerce.nextLesson} <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
                {active.description && <p>{active.description}</p>}
                {progressError && <p className="commerce-error" role="alert">{progressError}</p>}
              </div>
              {downloads}
            </>
          )}
          {!active && (
            <>
              <div className="commerce-video-unavailable">{t.commerce.noLessonsYet}</div>
              {downloads}
            </>
          )}
        </section>

        <aside className="commerce-lesson-list">
          <h3>
            {t.commerce.lessons}
            {lessons.length > 0 && (
              <span className="commerce-lesson-count">
                {activeIndex >= 0 ? `${activeIndex + 1}/${lessons.length}` : lessons.length}
              </span>
            )}
          </h3>
          <ul ref={lessonListRef}>
            {lessons.map((lesson, i) => (
              <li key={lesson.id}>
                <button
                  type="button"
                  className={lesson.id === active?.id ? 'is-active' : ''}
                  onClick={() => setActiveLessonId(lesson.id)}
                >
                  {completedLessonIds.includes(lesson.id)
                    ? <CheckCircle size={16} />
                    : <Circle size={16} />}
                  <span>
                    {i + 1}. {lesson.title}
                    <small>{formatDuration(lesson.durationSeconds)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </main>
  );
};

export default OnlineCoursePlayerPage;
