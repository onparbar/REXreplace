"use client";

import { addDays, format, parseISO } from "date-fns";
import { useMemo } from "react";
import { BrandedCalendar } from "@/components/ui/BrandedCalendar";
import { todayInVenue } from "@/lib/venue-time";
import { cn } from "@/lib/utils";

type Props = {
  date: string;
  onChange: (date: string) => void;
  compact?: boolean;
};

export function CustomerDatePicker({ date, onChange, compact = false }: Props) {
  const dates = useMemo(() => {
    const today = todayInVenue();
    const choices = Array.from({ length: 7 }, (_, index) =>
      format(addDays(parseISO(today), index), "yyyy-MM-dd"),
    );
    if (!choices.includes(date)) choices.push(date);
    return choices;
  }, [date]);

  return (
    <div className={cn("customer-date-picker", compact && "compact")}>
      <div className="customer-date-choices">
        {dates.map((choice, index) => (
          <button
            key={choice}
            type="button"
            className={cn(choice === date && "active")}
            onClick={() => onChange(choice)}
          >
            <span>{index === 0 && choice === todayInVenue() ? "Today" : format(parseISO(choice), "EEE")}</span>
            <strong>{format(parseISO(choice), "d")}</strong>
            <small>{format(parseISO(choice), "MMM")}</small>
          </button>
        ))}
      </div>
      <BrandedCalendar
        date={date}
        minDate={todayInVenue()}
        label="More dates"
        onChange={onChange}
        className="customer-date-more"
      />
    </div>
  );
}
