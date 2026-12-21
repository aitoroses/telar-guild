// Only the area can select a policy. Follow its last successful adoption,
// never a newer spec belonging to a different area or a pinned case.
export const investigationSchedules = `
area_rules AS MATERIALIZED (
  SELECT a.id AS area, f.seq AS opened, f.at_ms AS start,
    CASE WHEN moved.seq IS NULL THEN json_extract(a.data,'$.improvementSchedules')
    ELSE (
      SELECT rules.value FROM spec_artifacts s,
        json_each(s.canonical_json,'$.protocols.area.engineManagedFields.improvementSchedules.byField.values') rules
      WHERE s.cases_hash=moved.spec_version AND rules.key=json_extract(a.data,'$.area')
    ) END AS rules
  FROM cases a JOIN facts f ON f.case_id=a.id AND f.kind='case-opened'
  LEFT JOIN facts moved ON moved.seq=(
    SELECT MAX(m.seq) FROM facts m WHERE m.case_id=a.id AND m.kind='case-moved'
  )
  WHERE a.protocol='area' AND a.phase='open' AND a.state='open'
)`;
