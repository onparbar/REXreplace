import { it, expect } from "vitest";
import { cleaningSummary, cleaningEmployeeSummaries, cleaningWeekdaySummaries, type CleaningLogEntry } from "@/lib/cleaning-history";
const entry: CleaningLogEntry = {id:"1",employeeName:"First Employee",resourceCode:"P",endedAt:"2026-10-12T18:00:00Z",guestReadyAt:"2026-10-12T18:05:00Z",cleanedAt:"2026-10-12T18:10:00Z"};
it("averages completions separately from guest-alert responses without treating missing responses as zero",()=>{
  const rows=[entry,{...entry,id:"2",employeeName:"Second Employee",guestReadyAt:null,cleanedAt:"2026-10-12T18:30:00Z"}];
  expect(cleaningSummary(rows)).toEqual({count:2,averageCleaningSeconds:1200,averageResponseSeconds:300,guestResponseCount:1,withinBuffer:1});
  expect(cleaningEmployeeSummaries(rows)[0]).toMatchObject({name:"First Employee",count:1,averageCleaningSeconds:600,averageResponseSeconds:300});
  expect(cleaningSummary([])).toMatchObject({count:0,averageCleaningSeconds:null,averageResponseSeconds:null});
});

it("counts exactly fifteen minutes as on time, but not one second over", () => {
  const rows = ["18:15:00", "18:15:01"].map(time => ({ ...entry, cleanedAt: `2026-10-12T${time}Z` }));
  expect(cleaningSummary(rows).withinBuffer).toBe(1);
  expect(cleaningEmployeeSummaries(rows)[0].withinBuffer).toBe(1);
});

it("includes all seven weekdays and combines the same weekday across multiple weeks",()=>{
  const rows=[entry,{...entry,id:"2",endedAt:"2026-10-19T18:00:00Z",cleanedAt:"2026-10-19T18:20:00Z",guestReadyAt:null}];
  const weekdays=cleaningWeekdaySummaries(rows);
  expect(weekdays.map(row=>row.day)).toEqual(["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"]);
  expect(weekdays[0]).toMatchObject({count:2,averageCleaningSeconds:900,employees:[{name:"First Employee",count:2,averageCleaningSeconds:900}]});
  expect(weekdays[1]).toMatchObject({count:0,averageCleaningSeconds:null,employees:[]});
});

it("uses the venue's local completion weekday around midnight and daylight-saving changes",()=>{
  const beforeLocalMidnight={...entry,cleanedAt:"2026-10-12T02:00:00Z",endedAt:"2026-10-12T01:50:00Z",guestReadyAt:null};
  const fallback={...entry,id:"2",cleanedAt:"2026-11-01T06:30:00Z",endedAt:"2026-11-01T06:20:00Z",guestReadyAt:null};
  const weekdays=cleaningWeekdaySummaries([beforeLocalMidnight,fallback]);
  expect(weekdays[6]).toMatchObject({day:"Sunday",count:2,averageCleaningSeconds:600});
  expect(weekdays[0].count).toBe(0);
});

it("keeps room-filtered averages and employee attribution separate",()=>{
  const rows=[entry,{...entry,id:"2",resourceCode:"GR",employeeName:"Second Employee",cleanedAt:"2026-10-12T18:30:00Z"}];
  const prime=cleaningWeekdaySummaries(rows.filter(row=>row.resourceCode==="P"))[0];
  expect(prime).toMatchObject({count:1,averageCleaningSeconds:600,employees:[{name:"First Employee",count:1}]});
  const all=cleaningWeekdaySummaries(rows)[0];
  expect(all.count).toBe(2);expect(all.employees.map(person=>person.name)).toEqual(["First Employee","Second Employee"]);
});
