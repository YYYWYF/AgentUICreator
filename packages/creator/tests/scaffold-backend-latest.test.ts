import { describe, expect, it } from "vitest";
import { parseLatestBackendVersion } from "../src/scaffold/backend-latest.js";

function report(versions: string[]): string {
  return JSON.stringify({
    version: "1",
    pip_version: "24.3.1",
    install: versions.map(version => ({
      is_direct: false,
      is_yanked: false,
      requested: true,
      metadata: { metadata_version: "2.1", name: "ZA38.02-agent-core-cli", version, description: "long body" },
      download_info: { url: `https://packages.example.invalid/pypi/pkg/${version}/pkg-${version}.whl` },
    })),
    environment: { python_version: "3.12", sys_platform: "win32" },
  }, null, 2);
}

describe("parseLatestBackendVersion", () => {
  it("reads the version pip resolved for the report", () => {
    expect(parseLatestBackendVersion(report(["0.1.10"]))).toBe("0.1.10");
  });

  it("picks the highest valid version when the report lists several", () => {
    expect(parseLatestBackendVersion(report(["0.1.9", "0.1.10", "0.1.8"]))).toBe("0.1.10");
  });

  it("tolerates output printed before the JSON document", () => {
    expect(parseLatestBackendVersion(`WARNING: something\n${report(["0.1.9"])}`)).toBe("0.1.9");
  });

  it("reports nothing when pip would not install anything", () => {
    expect(parseLatestBackendVersion(report([]))).toBeUndefined();
  });

  it("ignores unknown or malformed output", () => {
    expect(parseLatestBackendVersion("")).toBeUndefined();
    expect(parseLatestBackendVersion("ERROR: No matching distribution found\n")).toBeUndefined();
    expect(parseLatestBackendVersion("{")).toBeUndefined();
    expect(parseLatestBackendVersion(JSON.stringify({ install: [{ metadata: { version: "0.1.8.dev1" } }] }))).toBeUndefined();
    expect(parseLatestBackendVersion(JSON.stringify({ install: [{ metadata: {} }, "x"] }))).toBeUndefined();
  });
});
