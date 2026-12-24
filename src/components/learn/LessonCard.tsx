import { Link } from "react-router-dom";
import { CheckCircle2, ChevronRight, Circle, Clock, FlaskConical, ListChecks } from "lucide-react";
import type { Lesson } from "@/content/learn/types";
import type { QuizRecord } from "@/content/learn/progress";
import { cn } from "@/lib/utils";

const LEVEL_INK = { Beginner: "text-bullish", Intermediate: "text-primary-ink", Advanced: "text-warning" } as const;

export default function LessonCard({ lesson, index, done, quiz, className }: { lesson: Lesson; index?: number; done: boolean; quiz?: QuizRecord; className?: string }) {
  return (
    // A disclosure row in a grouped list (Learn wraps rows in one group box). Stretched link: the
    // title's ::after covers the row, so the whole row is clickable while the link's accessible
    // name is exactly the visible title.
    <li className={cn("group relative flex items-start gap-3 px-4 py-3.5 transition-colors duration-fast hover:bg-control-track focus-within:shadow-[inset_0_0_0_3px_hsl(var(--primary)/0.5)]", className)}>
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {done ? <CheckCircle2 className="h-6 w-6 text-bullish" /> : index !== undefined ? <span className="grid h-6 w-6 place-items-center rounded-full border font-num text-[13px] font-semibold text-muted-foreground">{index + 1}</span> : <Circle className="h-6 w-6 text-muted-foreground-subtle" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="min-w-0 text-[15px] font-semibold leading-5 text-foreground">
            <Link to={`/learn/${lesson.slug}`} className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">
              {lesson.title}
              {done ? <span className="sr-only"> (completed)</span> : null}
            </Link>
          </h3>
        </div>
        <p className="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground">{lesson.summary}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-muted-foreground">
          <span className={cn("font-semibold", LEVEL_INK[lesson.level])}>{lesson.level}</span>
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3" aria-hidden="true" /> {lesson.minutes} min
          </span>
          {lesson.sims.length > 0 ? (
            <span className="inline-flex items-center gap-1">
              <FlaskConical className="h-3 w-3" aria-hidden="true" /> Interactive
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <ListChecks className="h-3 w-3" aria-hidden="true" />
            {quiz ? `Best ${quiz.best}/${quiz.total}` : `${lesson.quiz.length}-question quiz`}
          </span>
        </div>
      </div>
      <ChevronRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground-subtle" aria-hidden="true" />
    </li>
  );
}
