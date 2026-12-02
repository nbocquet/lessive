/** Profils des sous-commandes : ce qui est conservé, masqué ou remplacé par un repère. */
import type { EntityType, Mode, OperatorId } from "../core/types/index.ts";

export const COMMANDS = ["wash", "tidy", "clean"] as const;
export type Command = (typeof COMMANDS)[number];

export function isCommand(value: string): value is Command {
  return (COMMANDS as readonly string[]).includes(value);
}

export interface Profile {
  /** Active le pack `dates` (sinon les horodatages restent hors détection). */
  maskDates: boolean;
  mode: Mode;
  defaultOperator: OperatorId;
  byEntityType?: Partial<Record<EntityType, OperatorId>>;
  /** Types détectés mais laissés tels quels dans la sortie. */
  keep: ReadonlySet<EntityType>;
}

const NONE: ReadonlySet<EntityType> = new Set();

/** Sans sous-commande : comportement de la V1 (masquage, dates sur demande). */
export function profileFor(command: Command | undefined, maskDates: boolean): Profile {
  switch (command) {
    case "wash":
      return { maskDates: true, mode: "masking", defaultOperator: "categorize", keep: NONE };
    case "tidy":
      return {
        maskDates: true,
        mode: "masking",
        defaultOperator: "categorize",
        keep: new Set<EntityType>(["IP_ADDRESS", "DATE"]),
      };
    case "clean":
      return {
        maskDates: true,
        mode: "pseudonymization",
        defaultOperator: "pseudonymize",
        // Un repère stable sur un secret faciliterait les recoupements : toujours masqué.
        byEntityType: { SECRET: "categorize" },
        keep: NONE,
      };
    default:
      return { maskDates, mode: "masking", defaultOperator: "categorize", keep: NONE };
  }
}
