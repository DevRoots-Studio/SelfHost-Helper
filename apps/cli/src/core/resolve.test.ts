import type { Project } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { UsageError } from "./args.js";
import { matchProject } from "./resolve.js";

function project(id: string, name: string, slug: string, serviceId = `svc-${id}`): Project {
  return {
    id,
    name,
    slug,
    description: null,
    color: null,
    icon: null,
    categoryId: null,
    createdAt: 1,
    updatedAt: 1,
    services: [
      {
        id: serviceId,
        projectId: id,
        name: "app",
        kind: "web",
        driver: "native",
        source: { type: "localPath", path: "/tmp/app" },
        plan: null,
        restartPolicy: "on-failure",
        autoStart: false,
        limits: { cpus: null, memoryMb: null },
        port: 41000,
        url: "http://127.0.0.1:41000",
        status: "running",
        latestDeployment: null,
      },
    ],
  };
}

describe("matchProject", () => {
  const list = [
    project("prj-1", "My Blog", "my-blog", "svc-1"),
    project("prj-2", "My API", "my-api", "svc-2"),
    project("prj-3", "Database", "database", "svc-3"),
  ];

  it("matches by id, service id, slug, case-insensitive name, or unique prefix", () => {
    expect(matchProject(list, "prj-2").id).toBe("prj-2");
    expect(matchProject(list, "svc-3").id).toBe("prj-3");
    expect(matchProject(list, "my-blog").id).toBe("prj-1");
    expect(matchProject(list, "MY API").id).toBe("prj-2");
    expect(matchProject(list, "data").id).toBe("prj-3");
  });

  it("errors clearly on ambiguous prefix or unknown name", () => {
    expect(() => matchProject(list, "my")).toThrow(UsageError);
    expect(() => matchProject(list, "unknown")).toThrow(UsageError);
  });
});
