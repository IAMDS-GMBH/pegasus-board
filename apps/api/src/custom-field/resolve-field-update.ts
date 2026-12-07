import { fieldError } from "./field-error";
import { assertValidDefinition } from "./assert-valid-definition";
import {
  convertChoiceValue,
  isChoiceType,
  normalizeOptions,
  readHiddenOptions,
  readOptions,
} from "./choice-options";
import { toStoredCustomFieldValue } from "./stored-value";
import { isTextType } from "./text-types";
import type { HubFieldProperties } from "./hub-field-properties";

export type CurrentCustomField = {
  name: string;
  type: string;
  required: boolean;
  defaultValue: string | null;
  options: unknown;
  hiddenOptions: unknown;
  showOnCard: boolean;
  section: string | null;
  hubDefined: boolean;
  hubManaged: boolean;
};

export type CustomFieldUpdateInput = HubFieldProperties & {
  name?: string;
  type?: string;
  required?: boolean;
  defaultValue?: string | null;
  options?: string[];
  hiddenOptions?: string[];
  showOnCard?: boolean;
};

export type ResolvedFieldUpdate = {
  name: string;
  type: string;
  required: boolean;
  defaultValue: string | null;
  options: unknown;
  hiddenOptions: string[];
  showOnCard: boolean;
  section: string | null;
  hubDefined: boolean;
  hubManaged: boolean;
  removedOptions: string[];
};

function resolveType(field: CurrentCustomField, requested?: string) {
  const type = requested ?? field.type;
  if (type === field.type) return type;
  if (isChoiceType(type) && isChoiceType(field.type)) return type;
  if (isTextType(type) && isTextType(field.type)) return type;

  fieldError(
    "CUSTOM_FIELD_TYPE_LOCKED",
    "The type of a custom field can't change. Only dropdown and multiselect fields, and text, email and phone fields, can switch between each other.",
  );
}

function resolveDefault(
  field: CurrentCustomField,
  type: string,
  requested: string | null | undefined,
) {
  if (requested !== undefined) {
    if (requested === null || requested.trim() === "") return null;
    if (type === "date") return requested.trim();
    return toStoredCustomFieldValue(type, requested);
  }

  if (field.defaultValue === null || type === field.type) {
    return field.defaultValue;
  }
  if (isTextType(type))
    return toStoredCustomFieldValue(type, field.defaultValue);
  if (!isChoiceType(type) || !isChoiceType(field.type)) {
    return field.defaultValue;
  }

  const converted = convertChoiceValue(field.defaultValue, field.type, type);
  if (converted === undefined) {
    fieldError(
      "CUSTOM_FIELD_INVALID_DEFAULT",
      "The default has more than one option picked. Send a default with one option.",
    );
  }
  return converted || null;
}

export function resolveFieldUpdate(
  field: CurrentCustomField,
  input: CustomFieldUpdateInput,
): ResolvedFieldUpdate {
  const type = resolveType(field, input.type);

  const name = input.name === undefined ? field.name : input.name.trim();
  if (!name) fieldError("CUSTOM_FIELD_NAME_REQUIRED", "Name cannot be empty");

  if (
    (input.options !== undefined || input.hiddenOptions !== undefined) &&
    !isChoiceType(type)
  ) {
    fieldError(
      "CUSTOM_FIELD_OPTIONS_NOT_ALLOWED",
      "Only dropdown and multiselect fields have options",
    );
  }

  const previousOptions = readOptions(field.options);
  const options = isChoiceType(type)
    ? input.options === undefined
      ? previousOptions
      : normalizeOptions(input.options)
    : null;

  // Without new hidden options, keep the old ones that are still options.
  const hiddenOptions = !options
    ? []
    : input.hiddenOptions === undefined
      ? readHiddenOptions(field.hiddenOptions, options)
      : normalizeOptions(input.hiddenOptions);

  const required = input.required ?? field.required;
  const defaultValue = resolveDefault(field, type, input.defaultValue);

  assertValidDefinition({ name, type, defaultValue, options, hiddenOptions });

  return {
    name,
    type,
    required,
    defaultValue,
    options: options ?? field.options,
    hiddenOptions,
    showOnCard: input.showOnCard ?? field.showOnCard,
    // Pegasus fork (PEGA-123)
    section:
      input.section === undefined ? field.section : input.section || null,
    hubDefined: input.hubDefined ?? field.hubDefined,
    hubManaged: input.hubManaged ?? field.hubManaged,
    removedOptions: options
      ? previousOptions.filter((option) => !options.includes(option))
      : [],
  };
}
