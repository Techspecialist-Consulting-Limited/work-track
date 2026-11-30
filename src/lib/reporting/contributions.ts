import { summarise, type Hours, type Row } from "./analysis";

export function contributionDays(rows: Row[], hours: Hours) {
  const days = Map.groupBy(rows, (row) => row.date);
  return [...days].sort(([left], [right]) => right.localeCompare(left)).map(([date, daily]) => ({
    date,
    people: [...Map.groupBy(daily, (row) => row.employeeId)].map(([employeeId, own]) => ({
      employeeId,
      projects: [...Map.groupBy(own, (row) => JSON.stringify([row.organisationId, row.serviceId]))].map(([key, records]) => ({
        key,
        sample: records[0],
        summary: summarise(records, hours),
        // Entries are shown together only when both the description and the status are the same.
        contributions: [...Map.groupBy(records, (row) => JSON.stringify([row.description.trim(), row.workStatus ?? null]))].map(([groupKey, originals]) => {
          const description = originals[0].description.trim();
          const ordered = [...originals].sort((left, right) => left.startAt.localeCompare(right.startAt));
          const ranges: { startAt: string; endAt: string }[] = [];
          for (const record of ordered) {
            const last = ranges.at(-1);
            if (last && Date.parse(record.startAt) <= Date.parse(last.endAt)) {
              if (Date.parse(record.endAt) > Date.parse(last.endAt)) last.endAt = record.endAt;
            } else {
              ranges.push({ startAt: record.startAt, endAt: record.endAt });
            }
          }
          return { groupKey, description, records: ordered, ranges, summary: summarise(ordered, hours) };
        }),
      })),
    })),
  }));
}

export function organisationTagName(name: string) {
  return name.replace(/\s+Consult Limited$/i, "").replace(/[,\s]+(?:Limited|Ltd\.?|PLC|LLC|Inc\.?)$/i, "") || name;
}

export const organisationColours = [
  ["#edf2fa", "#344b70"], ["#eaf4ef", "#285742"], ["#f6edf5", "#654366"],
  ["#f8f1e6", "#694b23"], ["#edf1f4", "#3e5264"], ["#f9edf0", "#743c4e"],
] as const;

export function organisationColour(id: string) {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return organisationColours[(hash >>> 0) % organisationColours.length];
}
