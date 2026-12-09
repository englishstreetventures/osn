export type SeedGuest = {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly events: readonly string[];
};

export type SeedFamily = {
  readonly id: string;
  readonly publicId: string;
  readonly familyName: string;
  readonly guests: readonly SeedGuest[];
};

export const guests = [
  {
    id: "a0000000-0000-4000-8000-000000000001",
    publicId: "TESTONE-IVY-AA11",
    familyName: "Testfamily",
    guests: [
      {
        id: "b0000000-0000-4000-8000-000000000001",
        firstName: "Ada",
        lastName: "Testfamily",
        events: [
          "9f7a2c14-1b3d-4e5f-8a01-000000000001",
          "9f7a2c14-1b3d-4e5f-8a01-000000000003",
          "9f7a2c14-1b3d-4e5f-8a01-000000000004",
        ],
      },
    ],
  },
  {
    id: "a0000000-0000-4000-8000-000000000002",
    publicId: "TESTTWO-OAK-BB22",
    familyName: "Sampleton",
    guests: [
      {
        id: "b0000000-0000-4000-8000-000000000002",
        firstName: "Bo",
        lastName: "Sampleton",
        events: ["9f7a2c14-1b3d-4e5f-8a01-000000000003", "9f7a2c14-1b3d-4e5f-8a01-000000000004"],
      },
      {
        id: "b0000000-0000-4000-8000-000000000003",
        firstName: "Cleo",
        lastName: "Sampleton",
        events: ["9f7a2c14-1b3d-4e5f-8a01-000000000003", "9f7a2c14-1b3d-4e5f-8a01-000000000004"],
      },
      {
        id: "b0000000-0000-4000-8000-000000000004",
        firstName: "Dot",
        lastName: "Sampleton",
        events: ["9f7a2c14-1b3d-4e5f-8a01-000000000003"],
      },
    ],
  },
  {
    id: "a0000000-0000-4000-8000-000000000003",
    publicId: "TESTTRE-DEW-CC33",
    familyName: "Exampleton",
    guests: [
      {
        id: "b0000000-0000-4000-8000-000000000005",
        firstName: "Nori",
        lastName: "Exampleton",
        events: ["9f7a2c14-1b3d-4e5f-8a01-000000000001", "9f7a2c14-1b3d-4e5f-8a01-000000000003"],
      },
    ],
  },
  {
    id: "a0000000-0000-4000-8000-000000000004",
    publicId: "TESTFOR-JOY-DD44",
    familyName: "Placeholder",
    guests: [
      {
        id: "b0000000-0000-4000-8000-000000000006",
        firstName: "Eli",
        lastName: "Placeholder",
        events: [
          "9f7a2c14-1b3d-4e5f-8a01-000000000001",
          "9f7a2c14-1b3d-4e5f-8a01-000000000002",
          "9f7a2c14-1b3d-4e5f-8a01-000000000003",
          "9f7a2c14-1b3d-4e5f-8a01-000000000004",
          "9f7a2c14-1b3d-4e5f-8a01-000000000005",
        ],
      },
    ],
  },
] as const satisfies readonly SeedFamily[];
