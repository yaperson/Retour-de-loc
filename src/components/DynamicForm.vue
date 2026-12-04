<script setup>
import { computed } from 'vue'
import { useFormStore } from '../stores/form'
import { useConfigStore } from '../stores/config'

const store = useFormStore()
const configStore = useConfigStore()

const props = defineProps({
  mode: String
})

const savSet = computed(() => configStore.questionSets?.savReception || null)
const showSavSet = computed(() =>
  Boolean(savSet.value && (savSet.value.appliesToModes || []).includes(props.mode))
)

const generalSet = computed(() => configStore.questionSets?.general || null)
const showGeneralSet = computed(() =>
  Boolean(generalSet.value && (!generalSet.value.appliesToModes || generalSet.value.appliesToModes.includes(props.mode)))
)
const generalTitle = computed(() =>
  generalSet.value?.titleByMode?.[props.mode] || generalSet.value?.title || 'Questions générales'
)

const etatElements = computed(() => store.currentEtatElements || [])
const elementChoices = computed(() => configStore.elementChoices || [])

const setGeneralAnswer = (index, value) => { store.generalAnswers[index] = value }
const setSavAnswer = (index, value) => { store.savAnswers[index] = value }
const setEtatAnswer = (index, value) => { store.etatAnswers[index] = value }
</script>

<template>
  <div class="dynamic-form" v-if="store.typeMateriel">
    <!-- Questions spécifiques à la réception (ex: SAV) -->
    <div v-if="showSavSet && savSet.questions?.length">
      <h3 class="section-title">{{ savSet.title }}</h3>
      <div v-for="(q, i) in savSet.questions" :key="'sav' + i" class="question-block">
        <p>{{ q }}</p>
        <div class="buttons-choices">
          <button
            v-for="choice in savSet.choices"
            :key="choice.value"
            type="button"
            @click="setSavAnswer(i, choice.value)"
            :class="{ ['selected ' + (choice.style || 'validate')]: store.savAnswers[i] === choice.value }"
          >
            {{ choice.value }}
          </button>
        </div>
      </div>
    </div>

    <!-- État des éléments selon le type de matériel configuré -->
    <div v-if="etatElements.length > 0">
      <h3 class="section-title">État des éléments</h3>
      <div v-for="(el, i) in etatElements" :key="'etat' + i" class="question-block">
        <p>{{ el }}</p>
        <div class="buttons-choices">
          <button
            v-for="choice in elementChoices"
            :key="choice.value"
            type="button"
            @click="setEtatAnswer(i, choice.value)"
            :class="{ ['selected ' + (choice.style || 'validate')]: store.etatAnswers[i] === choice.value }"
          >
            {{ choice.value }}
          </button>
        </div>
      </div>
    </div>

    <!-- Questions Générales -->
    <div v-if="showGeneralSet && generalSet.questions?.length">
      <h3 class="section-title">{{ generalTitle }}</h3>
      <div v-for="(q, i) in generalSet.questions" :key="'gen' + i" class="question-block">
        <p>{{ q }}</p>
        <div class="buttons-choices">
          <button
            v-for="choice in generalSet.choices"
            :key="choice.value"
            type="button"
            @click="setGeneralAnswer(i, choice.value)"
            :class="{ ['selected ' + (choice.style || 'validate')]: store.generalAnswers[i] === choice.value }"
          >
            {{ choice.value }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.section-title {
  font-size: 1.1rem;
  font-weight: 600;
  margin-top: 1.5rem;
  margin-bottom: 1rem;
  border-bottom: 2px solid var(--border-color);
  padding-bottom: 0.5rem;
}
.question-block {
  margin-bottom: 1.5rem;
  padding: 1rem;
  background-color: var(--bg-color);
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
}
.question-block p {
  font-weight: 500;
  margin-bottom: 0.75rem;
  font-size: 0.95rem;
}
.buttons-choices {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.buttons-choices button {
  flex: 1;
  min-width: 80px;
}
.buttons-choices button.validate { background-color: var(--success); color: white; border-color: var(--success); }
.buttons-choices button.warning { background-color: var(--warning); color: white; border-color: var(--warning); }
.buttons-choices button.error { background-color: var(--danger); color: white; border-color: var(--danger); }
</style>
