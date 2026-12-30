/**
 * Библиотека компонентов интерфейса. Разделы собираются из этих деталей, а не из своих
 * классов Tailwind: тогда шапки, кнопки, метки и пустые состояния выглядят одинаково,
 * а новый раздел собирается быстрее. Живые примеры — на странице /kit
 */
export { ActionButton } from "./ActionButton";
export { Badge, Chip } from "./Badge";
export { BrandMark } from "./BrandMark";
export { Button, IconButton } from "./Button";
export { Card, CardSection } from "./Card";
export { CollapseAllButton } from "./CollapseAllButton";
export { Collapsible } from "./Collapsible";
export { CoverBadge, MakeCoverButton } from "./Cover";
export { Confirm, Dialog } from "./Dialog";
export { EmptyState, NoResults } from "./EmptyState";
export {
  ChoiceSelect,
  Field,
  FieldMessage,
  Input,
  REQUIRED,
  Select,
  Textarea,
  type ControlProps,
} from "./Field";
export { DropHint, FileDropZone } from "./FileDropZone";
export { FilterBar, FilterGroup, FilterMenu, FilterOption } from "./FilterBar";
export { ImageLink, ZoomLink } from "./ImageLink";
export { Lightbox, type LightboxSlide } from "./Lightbox";
export { InlineNotice, StatePanel } from "./Notice";
export { HeaderTabs, PageHeader, SectionHeader, type HeaderTab } from "./PageHeader";
export { QuoteList, type QuoteDraft, type QuoteItem } from "./QuoteList";
export { PageTitle } from "./PageTitle";
export { PeriodNav } from "./PeriodNav";
export { SaveState } from "./SaveState";
export { ScrollRow } from "./ScrollRow";
export { SearchInput } from "./SearchInput";
export { Segmented } from "./Segmented";
export { SectionIcon, type SectionLook } from "./SectionIcon";
export { SidebarSection } from "./SidebarSection";
export { SideFilters } from "./SideFilters";
export { LoadingNote, Spinner } from "./Spinner";
export { SuggestInput } from "./SuggestInput";
export { Switch } from "./Switch";
export { PanelTabs, TabLink } from "./Tabs";
export { TagMenu, type TagCount } from "./TagMenu";
export {
  buttonClassName,
  CHIP_STRIP_CLASS,
  filterControlClassName,
  FOCUS_RING,
  iconButtonClassName,
  optionClassName,
  POPOVER_CLASS,
  POPOVER_TRIGGER_CLASS,
  TAB_TRACK_CLASS,
  tabClassName,
  TONES,
  type ButtonSize,
  type ButtonVariant,
  type Tone,
} from "./styles";
export { ProgressBar } from "./ProgressBar";
