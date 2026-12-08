import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { CustomFieldDialog } from "@/components/project/custom-fields/field-dialog/custom-field-dialog";
import type { CustomFieldDefinition } from "@/components/project/custom-fields/types";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const m = vi.hoisted(() => ({
  createField: vi.fn(),
  updateField: vi.fn(),
}));

vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: () => 1,
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/mutations/custom-field/use-create-custom-field", () => ({
  default: () => ({ mutateAsync: m.createField, isPending: false }),
}));
vi.mock("@/hooks/mutations/custom-field/use-update-custom-field", () => ({
  default: () => ({ mutateAsync: m.updateField, isPending: false }),
}));

const platforms: CustomFieldDefinition = {
  id: "f1",
  projectId: "p1",
  name: "Platforms",
  type: "multiselect",
  required: false,
  defaultValue: '["Web"]',
  options: ["iOS", "Web"],
  hiddenOptions: [],
  position: 0,
  showOnCard: false,
  createdAt: "",
  updatedAt: "",
};

function renderDialog(field: CustomFieldDefinition | null = null) {
  const onOpenChange = vi.fn();
  render(
    <CustomFieldDialog
      projectId="p1"
      projectName="Website"
      field={field}
      open
      onOpenChange={onOpenChange}
    />,
  );
  return { dialog: screen.getByRole("dialog"), onOpenChange };
}

describe("CustomFieldDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.createField.mockResolvedValue({});
    m.updateField.mockResolvedValue({});
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [],
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("creates a dropdown with options added from the keyboard", async () => {
    const { dialog, onOpenChange } = renderDialog();
    const create = within(dialog).getByRole("button", {
      name: "settings:customFields.createField",
    });
    expect(create).toBeDisabled();

    fireEvent.click(
      within(dialog).getByRole("radio", {
        name: "settings:customFields.types.dropdown",
      }),
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", {
        name: "settings:customFields.nameLabel",
      }),
      { target: { value: " Size " } },
    );
    expect(
      within(dialog).getByText("settings:customFields.issues.optionsRequired"),
    ).toBeInTheDocument();

    const addOption = within(dialog).getByRole("textbox", {
      name: "settings:customFields.addOption",
    });
    for (const option of ["Small", "Large", "Small"]) {
      fireEvent.change(addOption, { target: { value: option } });
      fireEvent.keyDown(addOption, { key: "Enter" });
    }
    expect(
      within(dialog).getAllByRole("textbox", {
        name: "settings:customFields.renameOptionAria",
      }),
    ).toHaveLength(2);

    fireEvent.click(create);
    await waitFor(() =>
      expect(m.createField).toHaveBeenCalledWith({
        projectId: "p1",
        name: "Size",
        type: "dropdown",
        required: false,
        defaultValue: undefined,
        options: ["Small", "Large"],
        showOnCard: false,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith(
      "settings:customFields.createSuccess",
      { icon: expect.anything() },
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("puts a new field on the card when the switch is on", async () => {
    const { dialog } = renderDialog();
    fireEvent.change(
      within(dialog).getByRole("textbox", {
        name: "settings:customFields.nameLabel",
      }),
      { target: { value: "Ort" } },
    );
    const showOnCard = within(dialog).getByRole("switch", {
      name: "settings:customFields.showOnCard",
    });
    expect(showOnCard).not.toBeChecked();
    fireEvent.click(showOnCard);

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "settings:customFields.createField",
      }),
    );
    await waitFor(() =>
      expect(m.createField).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Ort", showOnCard: true }),
      ),
    );
  });

  // Pegasus fork (PEGA-123): the API decides, by whether tasks lack a value.
  it("lets a field be required without a default", () => {
    const { dialog } = renderDialog();
    fireEvent.change(
      within(dialog).getByRole("textbox", {
        name: "settings:customFields.nameLabel",
      }),
      { target: { value: "Customer" } },
    );
    fireEvent.click(
      within(dialog).getByRole("switch", {
        name: "settings:customFields.required",
      }),
    );
    expect(
      within(dialog).getByRole("button", {
        name: "settings:customFields.createField",
      }),
    ).toBeEnabled();
  });

  it("locks the type when editing and saves with the update endpoint", async () => {
    const { dialog } = renderDialog(platforms);
    expect(
      within(dialog).getByText("settings:customFields.typeLocked"),
    ).toBeInTheDocument();
    const dropdown = within(dialog).getByRole("radio", {
      name: "settings:customFields.types.dropdown",
    });
    expect(dropdown).toHaveAttribute("aria-checked", "true");
    expect(dropdown).toHaveAttribute("data-disabled");

    fireEvent.click(
      within(dialog).getAllByRole("button", {
        name: "settings:customFields.removeOptionAria",
      })[1],
    );
    const addOption = within(dialog).getByRole("textbox", {
      name: "settings:customFields.addOption",
    });
    fireEvent.change(addOption, { target: { value: "Android" } });
    fireEvent.keyDown(addOption, { key: "Enter" });

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "settings:customFields.save",
      }),
    );
    await waitFor(() =>
      expect(m.updateField).toHaveBeenCalledWith({
        id: "f1",
        data: {
          name: "Platforms",
          type: "multiselect",
          required: false,
          defaultValue: null,
          showOnCard: false,
          options: ["iOS", "Android"],
          hiddenOptions: [],
        },
      }),
    );
    expect(m.createField).not.toHaveBeenCalled();
  });

  it("hides an option when editing and drops it from the default", async () => {
    const { dialog } = renderDialog(platforms);
    const hide = within(dialog).getAllByRole("button", {
      name: "settings:customFields.hideOptionAria",
    })[1];
    expect(hide).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(hide);
    expect(
      within(dialog).getAllByRole("button", {
        name: "settings:customFields.showOptionAria",
      }),
    ).toHaveLength(1);

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "settings:customFields.save",
      }),
    );
    await waitFor(() =>
      expect(m.updateField).toHaveBeenCalledWith({
        id: "f1",
        data: expect.objectContaining({
          defaultValue: null,
          options: ["iOS", "Web"],
          hiddenOptions: ["Web"],
        }),
      }),
    );
  });

  it("offers no hide control while creating a field", () => {
    const { dialog } = renderDialog();
    fireEvent.click(
      within(dialog).getByRole("radio", {
        name: "settings:customFields.types.dropdown",
      }),
    );
    const addOption = within(dialog).getByRole("textbox", {
      name: "settings:customFields.addOption",
    });
    fireEvent.change(addOption, { target: { value: "Small" } });
    fireEvent.keyDown(addOption, { key: "Enter" });
    expect(
      within(dialog).queryByRole("button", {
        name: "settings:customFields.hideOptionAria",
      }),
    ).not.toBeInTheDocument();
  });

  // Pegasus fork (PEGA-86): Telefon and E-Mail started as text fields.
  it("lets a text field switch to phone while editing and keeps its default", async () => {
    const { dialog } = renderDialog({
      ...platforms,
      name: "Telefon",
      type: "text",
      defaultValue: "089 12345",
      options: null,
    });
    expect(
      within(dialog).getByText("settings:customFields.typeSwitchText"),
    ).toBeInTheDocument();
    for (const kind of ["number", "date", "dropdown", "boolean", "url"]) {
      expect(
        within(dialog).getByRole("radio", {
          name: `settings:customFields.types.${kind}`,
        }),
      ).toHaveAttribute("data-disabled");
    }

    fireEvent.click(
      within(dialog).getByRole("radio", {
        name: "settings:customFields.types.phone",
      }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "settings:customFields.save",
      }),
    );
    await waitFor(() =>
      expect(m.updateField).toHaveBeenCalledWith({
        id: "f1",
        data: expect.objectContaining({
          type: "phone",
          defaultValue: "089 12345",
        }),
      }),
    );
  });

  // Pegasus fork (PEGA-90): the reason shows in the user's language.
  it.each([
    [
      "the translated reason",
      new HttpError(400, 'Can\'t remove "Web" because tasks still use it.', {
        code: "CUSTOM_FIELD_OPTION_IN_USE",
      }),
      "settings:customFields.errors.optionInUse",
    ],
    [
      "the translated fallback",
      new Error("Network down"),
      "settings:customFields.updateError",
    ],
  ])("keeps the dialog open and shows %s", async (_name, error, text) => {
    m.updateField.mockRejectedValue(error);
    const { dialog, onOpenChange } = renderDialog(platforms);
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "settings:customFields.save",
      }),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  // Pegasus fork (PEGA-123): the Pegasus Hub owns these definitions.
  it("shows a Hub field read-only without saving", () => {
    const { dialog } = renderDialog({ ...platforms, hubDefined: true });

    expect(
      within(dialog).getByText("settings:customFields.hubDefinedHint"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("textbox", {
        name: "settings:customFields.nameLabel",
      }),
    ).toBeDisabled();
    expect(
      within(dialog).queryByRole("button", {
        name: "settings:customFields.save",
      }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: "common:actions.cancel" }),
    ).toBeNull();
  });

  it("does not toggle the switches of a Hub field", () => {
    const { dialog } = renderDialog({ ...platforms, hubDefined: true });

    for (const name of [
      "settings:customFields.required",
      "settings:customFields.showOnCard",
    ]) {
      const toggle = within(dialog).getByRole("switch", { name });
      const before = toggle.getAttribute("aria-checked");
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-checked")).toBe(before);
    }
    for (const radio of within(dialog).getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-disabled", "true");
    }
  });
});
