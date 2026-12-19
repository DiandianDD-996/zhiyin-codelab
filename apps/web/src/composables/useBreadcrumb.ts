import { ref } from "vue";

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

const customCrumbs = ref<BreadcrumbItem[] | null>(null);

export function useBreadcrumb() {
  function setBreadcrumbs(items: BreadcrumbItem[] | null) {
    customCrumbs.value = items;
  }
  function clearBreadcrumbs() {
    customCrumbs.value = null;
  }
  return {
    customCrumbs,
    setBreadcrumbs,
    clearBreadcrumbs,
  };
}
