<template>
  <div>
    <v-card class="pa-4 project-card">
    <div class="transfer-hint mb-4">Archives contain project files and selected settings. Stop projects before replacing them. Changes to redundancy and service settings require an application restart or service reinstallation to take effect.</div>
    <v-alert v-if="skippedLinks.length" type="warning" variant="tonal" class="mb-4" closable @click:close="skippedLinks = []">
      Export completed. Circular links were skipped and will not be restored:
      <ul class="ml-6"><li v-for="link in skippedLinks" :key="link">{{ link }}</li></ul>
    </v-alert>
    <div class="table-actions">
      <v-btn size="small" class="action-btn" prepend-icon="mdi-export" color="grey" :disabled="busy" @click="openExport">Export</v-btn>
      <v-btn size="small" class="action-btn" prepend-icon="mdi-import" color="grey" :loading="busy" @click="inspect">Import</v-btn>
    </div>
    <div v-if="busy && progress.operation === 'inspect'" class="mb-4">
      <div>{{ progress.stage }} — {{ progress.percent }}%</div>
      <v-progress-linear :model-value="progress.percent" color="on-surface" height="8" />
    </div>
    </v-card>

    <v-dialog v-model="exportDialog" width="calc(100vw - 32px)" max-width="calc(100vw - 32px)" content-class="transfer-dialog-overlay-content" persistent>
      <v-card class="transfer-dialog-card">
        <v-toolbar flat density="compact">
          <v-toolbar-title>Export projects and settings</v-toolbar-title>
          <v-spacer />
          <v-btn icon :disabled="busy" @click="exportDialog = false"><v-icon>mdi-close</v-icon></v-btn>
        </v-toolbar>
        <v-card-text class="transfer-dialog-body">
          <h3>Projects</h3>
          <p v-if="!projects.length" class="text-medium-emphasis">No projects available.</p>
          <v-checkbox v-for="project in projects" :key="project.id" v-model="exportSelection.projects" :value="project.id" :label="project.name" hide-details density="compact" />
          <v-divider class="my-4" />
          <h3>Application settings</h3>
          <v-checkbox v-for="group in groups" :key="group.key" v-model="exportSelection.groups" :value="group.key" :label="group.label" hide-details density="compact" />
        </v-card-text>
        <div v-if="busy && progress.operation === 'export'" class="px-4 pb-2"><div>{{ progress.stage }} — {{ progress.percent }}%</div><v-progress-linear :model-value="progress.percent" color="on-surface" height="8" /></div>
        <v-card-actions class="transfer-dialog-actions"><v-spacer /><v-btn variant="text" color="grey" :disabled="busy" @click="exportDialog = false">Cancel</v-btn><v-btn color="success" :loading="busy" @click="exportArchive">Export</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="importDialog" width="calc(100vw - 32px)" max-width="calc(100vw - 32px)" content-class="transfer-dialog-overlay-content" persistent>
      <v-card class="transfer-dialog-card">
        <v-toolbar flat density="compact">
          <v-toolbar-title>Review import</v-toolbar-title>
          <v-spacer />
          <v-btn icon :disabled="busy" @click="importDialog = false"><v-icon>mdi-close</v-icon></v-btn>
        </v-toolbar>
        <v-card-text v-if="preview" class="transfer-dialog-body">
          <v-alert type="warning" variant="tonal" class="mb-4">Selected conflicts replace the listed projects and their complete folders, or the complete configuration section. Review before importing.</v-alert>
          <h3>Projects</h3>
          <p v-if="!preview.projects.length">No projects in this archive.</p>
          <div v-for="project in preview.projects" :key="project.id" class="review-item">
            <v-checkbox v-model="importSelection.projects" :value="project.id" :label="project.name + (project.conflict ? ' — replaces existing project' : ' — new project')" hide-details density="compact" />
            <p v-if="project.conflict" class="text-warning ml-9">Will replace: {{ project.existing.map(p => p.name + ' (' + p.id + ')').join(', ') }}</p>
            <v-expansion-panels class="mt-2"><v-expansion-panel title="Compare project settings"><v-expansion-panel-text><div class="comparison"><div><strong>Current</strong><pre>{{ pretty(project.existing) }}</pre></div><div><strong>Archive</strong><pre>{{ pretty(project.incoming) }}</pre></div></div></v-expansion-panel-text></v-expansion-panel></v-expansion-panels>
          </div>
          <v-divider class="my-5" />
          <h3>Application settings</h3>
          <p v-if="!preview.groups.length">No application settings in this archive.</p>
          <div v-for="group in preview.groups" :key="group.key" class="review-item">
            <v-checkbox v-model="importSelection.groups" :value="group.key" :label="label(group.key) + (group.conflict ? ' — different' : ' — identical')" hide-details density="compact" />
            <v-expansion-panels class="mt-2"><v-expansion-panel title="Compare values"><v-expansion-panel-text><div class="comparison"><div><strong>Current</strong><pre>{{ pretty(group.existing) }}</pre></div><div><strong>Archive</strong><pre>{{ pretty(group.incoming) }}</pre></div></div></v-expansion-panel-text></v-expansion-panel></v-expansion-panels>
          </div>
        </v-card-text>
        <div v-if="busy && progress.operation === 'import'" class="px-4 pb-2"><div>{{ progress.stage }} — {{ progress.percent }}%</div><v-progress-linear :model-value="progress.percent" color="on-surface" height="8" /></div>
        <v-card-actions class="transfer-dialog-actions"><v-spacer /><v-btn variant="text" color="grey" :disabled="busy" @click="importDialog = false">Cancel</v-btn><v-btn color="success" :loading="busy" @click="applyImport">Import selected</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onUnmounted } from 'vue';
import { notify } from '../utils/notify.js';

const groups = [{ key: 'redundancy', label: 'Redundancy' }, { key: 'service', label: 'Windows service' }, { key: 'startupProjectWindow', label: 'Startup project window' }];
const projects = ref([]), preview = ref(null), busy = ref(false), exportDialog = ref(false), importDialog = ref(false);
const skippedLinks = ref([]);
const progress = reactive({ operation: '', percent: 0, stage: '' });
const unsubscribeProgress = window.api.onTransferProgress(data => Object.assign(progress, data));
onUnmounted(unsubscribeProgress);
const exportSelection = reactive({ projects: [], groups: [] });
const importSelection = reactive({ projects: [], groups: [] });
const label = key => groups.find(g => g.key === key)?.label || key;
const pretty = value => JSON.stringify(value, null, 2);
async function openExport() {
  try { const settings = await window.api.get('/checkSettings'); projects.value = settings.projects || []; exportSelection.projects = []; exportSelection.groups = []; exportDialog.value = true; }
  catch (error) { notify.error(error.message); }
}
async function exportArchive() {
  if (!exportSelection.projects.length && !exportSelection.groups.length) return notify.error('Select at least one item.');
  Object.assign(progress, { operation: 'export', percent: 0, stage: 'Preparing export' });
  skippedLinks.value = [];
  busy.value = true;
  try { const result = await window.api.post('/transfer/export', { projects: [...exportSelection.projects], groups: [...exportSelection.groups] }); if (!result.status) notify.error(result.message); else if (!result.canceled) { exportDialog.value = false; skippedLinks.value = result.skippedLinks || []; if (skippedLinks.value.length) notify.warning('Export completed with skipped circular links.'); else notify.success('Archive exported successfully.'); } }
  catch (error) { notify.error(error.message); } finally { busy.value = false; }
}
async function inspect() {
  Object.assign(progress, { operation: 'inspect', percent: 0, stage: 'Select archive' });
  busy.value = true;
  try { const result = await window.api.post('/transfer/inspect'); if (!result.status) notify.error(result.message); else if (!result.canceled) { preview.value = result; importSelection.projects = []; importSelection.groups = []; importDialog.value = true; } }
  catch (error) { notify.error(error.message); } finally { busy.value = false; }
}
async function applyImport() {
  if (!importSelection.projects.length && !importSelection.groups.length) return notify.error('Select at least one item.');
  Object.assign(progress, { operation: 'import', percent: 0, stage: 'Preparing import' });
  busy.value = true;
  try { const result = await window.api.post('/transfer/import', { file: preview.value.file, token: preview.value.token, archiveHash: preview.value.archiveHash, selection: { projects: [...importSelection.projects], groups: [...importSelection.groups] } }); if (!result.status) notify.error(result.message); else { importDialog.value = false; notify.success('Import completed. Restart the application to apply settings.'); } }
  catch (error) { notify.error(error.message); } finally { busy.value = false; }
}
</script>

<style scoped>
:deep(.transfer-dialog-overlay-content) { margin: 0; height: 100vh; max-height: 100vh; }
.transfer-dialog-card { width: 100%; max-width: 100%; height: 100%; max-height: 100%; display: flex; flex-direction: column; }
.transfer-dialog-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.transfer-dialog-actions { flex-shrink: 0; }
.table-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.transfer-hint { color: rgba(var(--v-theme-on-surface), .6); font-size: 0.875rem; }
.action-btn { width: 160px; justify-content: start !important; }
.review-item { padding: 12px 0; border-bottom: 1px solid rgba(var(--v-theme-on-surface), .12); }
.comparison { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow: auto; font-size: 12px; }
</style>
