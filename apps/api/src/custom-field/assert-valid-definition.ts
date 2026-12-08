import { isChoiceType, parseChoiceValue } from "./choice-options";
import {
  isCustomFieldValueEmpty,
  validateCustomFieldValue,
} from "../task/validate-task-fields";
import { fieldError } from "./field-error";

const NUMBER_PATTERN = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;

type CustomFieldDefinitionInput = {
  name: string;
  type: string;
  defaultValue?: string | null;
  options?: string[] | null;
  hiddenOptions?: string[];
};

function invalidDefault(message: string): never {
  fieldError("CUSTOM_FIELD_INVALID_DEFAULT", message);
}

function assertValidDefaultForType(
  trimmedValue: string,
  { name, type, options }: CustomFieldDefinitionInput,
) {
  if (type === "number") {
    const parsed = Number(trimmedValue);
    if (
      !NUMBER_PATTERN.test(trimmedValue) ||
      Number.isNaN(parsed) ||
      !Number.isFinite(parsed)
    ) {
      invalidDefault(
        "Default value must be a valid number for number type fields",
      );
    }
    return;
  }

  if (type === "boolean") {
    if (trimmedValue !== "true" && trimmedValue !== "false") {
      invalidDefault(
        "Default value must be 'true' or 'false' for boolean type fields",
      );
    }
    return;
  }

  if (type === "date") {
    const error = validateCustomFieldValue(trimmedValue, "date", name);
    if (error) invalidDefault(error);
    return;
  }

  if (type === "url" || type === "email" || type === "phone") {
    const error = validateCustomFieldValue(trimmedValue, type, name);
    if (error) invalidDefault(error);
    return;
  }

  if (type === "dropdown" && options && options.length > 0) {
    const normalizedOptions = options.map((option) => option.trim());
    if (!normalizedOptions.includes(trimmedValue)) {
      invalidDefault("Default value must be one of the dropdown options");
    }
  }
}

function assertValidHiddenOptions({
  type,
  defaultValue,
  options,
  hiddenOptions = [],
}: CustomFieldDefinitionInput) {
  if (hiddenOptions.length === 0) return;
  if (!isChoiceType(type)) {
    fieldError(
      "CUSTOM_FIELD_OPTIONS_NOT_ALLOWED",
      "Only dropdown and multiselect fields have options",
    );
  }

  const known = new Set((options ?? []).map((option) => option.trim()));
  if (hiddenOptions.some((option) => !known.has(option))) {
    fieldError(
      "CUSTOM_FIELD_HIDDEN_OPTION_UNKNOWN",
      "Hidden options must be options of this field",
    );
  }

  const picked = parseChoiceValue(defaultValue ?? null, type);
  if (picked.some((option) => hiddenOptions.includes(option))) {
    fieldError(
      "CUSTOM_FIELD_HIDDEN_DEFAULT",
      "The default can't be a hidden option",
    );
  }
}

export function assertValidDefinition(input: CustomFieldDefinitionInput) {
  // Pegasus fork (PEGA-123): `required` no longer needs a default; see
  // assertEveryTaskHasValue.
  const { name, type, defaultValue, options } = input;

  const trimmedValue = defaultValue?.trim();
  if (trimmedValue) {
    assertValidDefaultForType(trimmedValue, input);
  }

  if (type === "dropdown" && (!options || options.length < 1)) {
    fieldError(
      "CUSTOM_FIELD_TOO_FEW_OPTIONS",
      "Dropdown fields must have at least one option",
    );
  }

  if (type === "multiselect") {
    const normalizedOptions = new Set(
      (options ?? []).map((option) => option.trim()).filter(Boolean),
    );
    if (normalizedOptions.size < 2) {
      fieldError(
        "CUSTOM_FIELD_TOO_FEW_OPTIONS",
        "Multiselect fields must have at least 2 options",
      );
    }
  }

  if (type === "multiselect" && defaultValue != null) {
    if (!isCustomFieldValueEmpty(defaultValue, "multiselect")) {
      const error = validateCustomFieldValue(
        defaultValue,
        "multiselect",
        name,
        options,
      );
      if (error) invalidDefault(error);
    }
  }

  assertValidHiddenOptions(input);
}
