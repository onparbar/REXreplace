import { it, expect } from "vitest";
import { cleaningSummary, cleaningEmployeeSummaries, type CleaningLogEntry } from "@/lib/cleaning-history";
const entry: CleaningLogEntry = {id:"1",employeeName:"First Employee",resourceCode:"P",endedAt:"2026-10-12T18:00:00Z",guestReadyAt:"2026-10-12T18:05:00Z",cleanedAt:"2026-10-12T18:10:00Z"};
it("averages completions separately from guest-alert responses without treating missing responses as zero",()=>{
  const rows=[entry,{...entry,id:"2",employeeName:"Second Employee",guestReadyAt:null,cleanedAt:"2026-10-12T18:30:00Z"}];
  expect(cleaningSummary(rows)).toEqual({count:2,averageCleaningSeconds:1200,averageResponseSeconds:300,guestResponseCount:1,withinTwentyMinutes:1});
  expect(cleaningEmployeeSummaries(rows)[0]).toMatchObject({name:"First Employee",count:1,averageCleaningSeconds:600,averageResponseSeconds:300});
  expect(cleaningSummary([])).toMatchObject({count:0,averageCleaningSeconds:null,averageResponseSeconds:null});
});
