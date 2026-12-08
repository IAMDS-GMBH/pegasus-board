import { brand } from "@/brand";
import { useInstanceNameStore } from "@/store/instance-name";

export default function PageTitle({ title }: { title?: string }) {
  const instanceName = useInstanceNameStore((state) => state.instanceName);
  if (!title) return null;

  // Pegasus fork (WWK): an instance without its own name carries the brand.
  const appName = instanceName === "Kaneo" ? brand.name : instanceName;
  return <title>{appName === "Kaneo" ? title : `${title} | ${appName}`}</title>;
}
