import { planAssetFingerprintSql } from './plan-asset-sources.js';

export function envelopeSourcesSql(job) {
  const value = key => `json_extract(${job}.payload_json,'$.${key}')`;
  return `EXISTS (SELECT 1 FROM project_technical_plans WHERE project_id=${job}.project_id AND version=${value('planVersion')})
    AND COALESCE((SELECT version FROM economic_offer_drafts WHERE project_id=${job}.project_id),0)=${value('economicOfferVersion')}
    AND (${planAssetFingerprintSql.replace('project_id = ?',`project_id = ${job}.project_id`)})=${value('assetFingerprint')}
    AND (${value('sourceWordId')} IS NULL OR EXISTS (SELECT 1 FROM jobs w JOIN job_artifacts a ON a.job_id=w.id
      WHERE w.id=${value('sourceWordId')} AND w.project_id=${job}.project_id AND w.owner_id=${job}.owner_id
        AND a.deleted_at IS NULL AND a.edit_revision=${value('sourceWordRevision')}))`;
}

export function readEnvelopeWord(env, ownerId, projectId, planVersion, batchId) {
  return env.DB.prepare(`SELECT j.id,a.edit_revision AS revision FROM jobs j JOIN job_artifacts a ON a.job_id=j.id
    WHERE j.owner_id=? AND j.project_id=? AND j.kind='technical-plan.export-word' AND j.state='succeeded' AND a.deleted_at IS NULL
      AND json_extract(j.payload_json,'$.bidDocument')='technical' AND json_extract(j.payload_json,'$.planVersion')=?
      AND (a.edit_revision>0 OR json_extract(j.payload_json,'$.assetFingerprint')=(${planAssetFingerprintSql}))
      AND (? IS NULL OR json_extract(j.payload_json,'$.draftBatchId')=?) ORDER BY a.edit_revision>0 DESC,j.rowid DESC LIMIT 1`)
    .bind(ownerId,projectId,planVersion,projectId,batchId ?? null,batchId ?? null).first();
}
