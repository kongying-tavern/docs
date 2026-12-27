<script setup lang="ts">
import { withBase } from 'vitepress'
import { computed, onMounted, ref, watch } from 'vue'
import { ASSET_ORIGIN } from '@/src/constants/site.ts'
import { isLinkExternal, isRelativeLink } from '../../lib/link.ts'

const props = withDefaults(defineProps<CardProps>(), {
  desc: '',
  logo: '',
  color: '',
  link: '',
  cover: '',
  theme: 'normal',
  hoverShadow: false,
  shadow: false,
})

const DOMAIN_FROM_URL_REGEX = /(?:https?:\/\/)?(?:www\.)?([^/]+)\//

const LEADING_DOT_SLASH_REGEX = /(\.\/|\/)/g

interface CardProps {
  title: string
  desc?: string
  logo?: string
  link?: string
  color?: string
  cover?: string
  hoverShadow?: boolean
  shadow?: boolean
  theme?: 'medium' | 'normal'
}

const iconMap: Record<string, string> = {
  'bilibili.com': 'i-custom-bilibili',
  'txc.qq.com': 'i-custom-txc',
  'support.qq.com': 'i-custom-txc',
  'youtube.com': 'i-logos-youtube-icon',
  'twitter.com': 'i-logos-twitter',
  'x.com': 'i-logos-twitter',
  'discord': 'i-logos-discord-icon',
  'reddit.com': 'i-logos-reddit-icon',
  'baidu.com': 'i-custom-baidu',
  'qq.com': 'i-custom-qq',
  'weixitianli.com': 'i-custom-wxtl',
}

const coverLoading = ref(Boolean(props.cover))
watch(() => props.cover, cover => coverLoading.value = Boolean(cover))

function imgErrorHandler(e: Event) {
  coverLoading.value = false
  const target = e.target as HTMLImageElement
  target.classList.add('load-error')
  target.src = `${ASSET_ORIGIN}/images/noImage.png`
}

const iconLink = computed(() => {
  let icon = ''
  if (props.logo === '' && props.link) {
    const linkDomain = props.link.match(DOMAIN_FROM_URL_REGEX)
    if (linkDomain && linkDomain[1]) {
      const domain = linkDomain[1]
      for (const key in iconMap) {
        if (domain.includes(key)) {
          icon = iconMap[key]
          break
        }
      }
    }
  }
  return icon
})

const isExternal = computed(() => isLinkExternal(props.link))

const logoLink = computed(() => {
  if (
    props.logo === 'self'
    || props.logo.includes('yuanshen.site')
    || isRelativeLink(props.link)
  ) {
    return withBase('/imgs/common/logo/logo_128.png')
  }
  if (props.logo === '' && iconLink.value === '')
    return 'no-logo'
  return isRelativeLink(props.logo) ? withBase(props.logo) : props.logo
})

const logoMissing = computed(() => logoLink.value === 'no-logo')

const coverLink = computed(() =>
  isRelativeLink(props.cover) ? withBase(props.cover) : props.cover,
)

const origin = ref('')
onMounted(() => origin.value = location.origin)

const descText = computed(() => {
  if (props.desc) {
    return props.desc
  }
  if (isRelativeLink(props.link)) {
    const prefix: string = props.link.substring(0, 3).replace(LEADING_DOT_SLASH_REGEX, '')
    const suffix: string = props.link.substring(3)
    return origin.value + withBase(`/${prefix}${suffix}`)
  }
  return props.link || ''
})
</script>

<template>
  <a
    :href="isExternal ? link : withBase(link)"
    :target="isExternal ? '_blank' : '_self'"
    class="card no-icon"
    :class="[`card-theme-${theme}`, { 'card-hover': hoverShadow }]"
    :title="title"
    :style="{
      ...(color ? { background: color } : null),
      ...(shadow ? { 'box-shadow': 'var(--vp-shadow-1)' } : null),
    }"
    :is-external-link="isExternal ? 'true' : 'false'"
  >
    <div v-if="cover" class="card-cover-container" :class="{ 'skeleton-animation': coverLoading }">
      <img
        class="card-cover-img no-zoomable"
        :src="coverLink"
        alt=""
        @load="coverLoading = false"
        @error="imgErrorHandler"
      >
    </div>

    <div class="card-footer">
      <div v-if="iconLink || !logoMissing" class="card-media" aria-hidden="true">
        <span v-if="iconLink" class="card-icon" :class="iconLink" />
        <img v-else class="no-zoomable card-logo" :src="logoLink" alt="">
      </div>

      <div class="card-content">
        <div class="card-title">
          {{ title }}
        </div>
        <hr v-if="theme === 'normal' && descText">
        <div v-if="descText" class="card-desc">
          {{ descText }}
        </div>
      </div>

      <span v-if="theme === 'medium' && isExternal" class="card-external-icon i-lucide-arrow-up-right" aria-hidden="true" />
    </div>
  </a>
</template>

<style>
.card {
  --card-media-size: 3rem;
  --card-icon-size: 2rem;

  display: flex;
  flex-direction: column;
  align-items: stretch;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  margin: 0.75rem 0;
  border: 1px solid transparent;
  border-radius: 0.75rem;
  background-color: var(--vp-c-bg-alt);
  color: inherit;
  text-decoration: none !important;
  transition:
    border-color 0.25s ease,
    box-shadow 0.25s ease,
    transform 0.25s ease !important;

  &:hover {
    border-color: var(--vp-c-brand-2);
  }

  &:focus-visible {
    outline: 2px solid var(--vp-c-brand-1);
    outline-offset: 2px;
  }
}

.card-hover:hover {
  transform: translate3d(0, -4px, 0);
  border-color: var(--vp-c-brand-1);
  box-shadow: var(--vp-shadow-2);
}

[card-grid],
.card-grid:has(> .card) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  gap: 1rem;

  > .card {
    max-width: none;
    margin: 0;
  }
}

.card-theme-normal {
  max-width: 360px;
}

.card-cover-container {
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 160px;
  flex-shrink: 0;
  margin: 0;
  border-radius: 0.75rem 0.75rem 0 0;
}

.card .card-cover-img {
  display: block;
  width: 100%;
  height: 100%;
  margin: 0;
  object-fit: cover;
}

.card-footer {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.75rem;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: calc(var(--card-media-size) + 2rem);
  margin: 0;
  padding: 1rem;
}

.card-media {
  display: grid;
  flex: 0 0 var(--card-media-size);
  place-items: center;
  width: var(--card-media-size);
  height: var(--card-media-size);
}

.card .card-icon {
  display: block;
  width: var(--card-icon-size);
  height: var(--card-icon-size);
  margin: 0;
  padding: 0;
}

/* VitePress adds block margins to every image in .vp-doc. */
.card .card-logo {
  display: block;
  width: 100%;
  height: 100%;
  margin: 0;
  border-radius: 50%;
  object-fit: cover;
}

.card-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.card-title {
  font-family: var(--vp-font-family-subtitle);
  font-size: 1.1em;
  font-weight: 500;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.card .card-content hr {
  width: 100%;
  margin: 0;
}

.card-desc {
  color: var(--vp-c-text-2);
  font-size: 0.9em;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.card-theme-medium {
  --card-media-size: 2.5rem;
  --card-icon-size: 1.75rem;

  .card-footer {
    min-height: calc(var(--card-media-size) + 1rem);
    padding: 0.5rem 0.75rem;
  }

  .card-title {
    font-size: 1rem;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
  }

  .card-desc {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
  }
}

.card .card-external-icon {
  width: 1rem;
  height: 1rem;
  flex: none;
  align-self: flex-start;
  margin-top: 0.125rem;
  color: var(--vp-c-text-3);
}
</style>
