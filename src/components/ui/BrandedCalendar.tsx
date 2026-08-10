"use client";

import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

type Props = {
  date: string;
  onChange: (date: string) => void;
  label?: string;
  minDate?: string;
  maxDate?: string;
  align?: "start" | "end";
  className?: string;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function BrandedCalendar({
  date,
  onChange,
  label = "Choose date",
  minDate,
  maxDate,
  align = "start",
  className,
}: Props) {
  const selected = parseISO(date);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => startOfMonth(selected));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const days = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(month)),
        end: endOfWeek(endOfMonth(month)),
      }),
    [month],
  );
  const min = minDate ? parseISO(minDate) : null;
  const max = maxDate ? parseISO(maxDate) : null;
  const today = new Date();

  return (
    <div ref={rootRef} className={cn("branded-calendar", className)}>
      <button
        type="button"
        className="branded-calendar-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) setMonth(startOfMonth(parseISO(date)));
          setOpen((current) => !current);
        }}
      >
        <CalendarDays size={18} />
        <span>{label}</span>
        <strong>{format(selected, "MMM d, yyyy")}</strong>
      </button>

      {open && (
        <div
          className={cn("branded-calendar-popover", align === "end" && "align-end")}
          role="dialog"
          aria-label={label}
        >
          <div className="branded-calendar-heading">
            <div>
              <span>Choose your date</span>
              <strong>{format(month, "MMMM yyyy")}</strong>
            </div>
            <div className="branded-calendar-nav">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => setMonth((current) => subMonths(current, 1))}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => setMonth((current) => addMonths(current, 1))}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>

          <div className="branded-calendar-weekdays" aria-hidden="true">
            {WEEKDAYS.map((weekday) => <span key={weekday}>{weekday}</span>)}
          </div>
          <div className="branded-calendar-grid">
            {days.map((day) => {
              const disabled = Boolean(
                (min && day < min) || (max && day > max),
              );
              return (
                <button
                  key={day.toISOString()}
                  type="button"
                  className={cn(
                    !isSameMonth(day, month) && "outside-month",
                    isSameDay(day, today) && "today",
                    isSameDay(day, selected) && "selected",
                  )}
                  disabled={disabled}
                  aria-label={format(day, "EEEE, MMMM d, yyyy")}
                  aria-pressed={isSameDay(day, selected)}
                  onClick={() => {
                    onChange(format(day, "yyyy-MM-dd"));
                    setOpen(false);
                  }}
                >
                  {format(day, "d")}
                </button>
              );
            })}
          </div>
          <div className="branded-calendar-footer">
            <span>On Par reservations</span>
            {(!min || today >= min) && (!max || today <= max) && (
              <button
                type="button"
                onClick={() => {
                  onChange(format(today, "yyyy-MM-dd"));
                  setOpen(false);
                }}
              >
                Today
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
