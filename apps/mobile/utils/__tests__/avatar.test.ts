/** #2068 — avatars are compressed before upload, and failures are readable. */
const mockContext = { resize: jest.fn(), renderAsync: jest.fn() };
const mockSave = jest.fn();
const mockLaunch = jest.fn();

jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: { manipulate: jest.fn(() => mockContext) },
}));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: (options: unknown) => mockLaunch(options),
}));
jest.mock("../indexerConfig", () => ({
  resolveIndexerBaseUrl: jest.fn(async () => "https://indexer.example.com"),
}));

import { AVATAR_SIZE, compressAvatar, pickAvatar, uploadAvatar } from "../avatar";

const originalFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockContext.renderAsync.mockResolvedValue({ saveAsync: mockSave });
  mockSave.mockResolvedValue({ uri: "file:///small.jpg" });
  global.fetch = fetchMock as never;
});
afterEach(() => {
  global.fetch = originalFetch;
});

it("returns null when the user cancels the picker", async () => {
  mockLaunch.mockResolvedValue({ canceled: true, assets: null });
  await expect(pickAvatar()).resolves.toBeNull();
});

it("shrinks a large image and re-encodes it as compressed JPEG", async () => {
  await expect(compressAvatar({ uri: "file:///big.png", width: 4000 })).resolves.toBe(
    "file:///small.jpg"
  );
  expect(mockContext.resize).toHaveBeenCalledWith({ width: AVATAR_SIZE });
  const options = mockSave.mock.calls[0]![0];
  expect(options.format).toBe("jpeg");
  expect(options.compress).toBeLessThan(1);
});

it("does not enlarge a small image, but still compresses it", async () => {
  await compressAvatar({ uri: "file:///tiny.png", width: 100 });
  expect(mockContext.resize).not.toHaveBeenCalled();
  expect(mockSave).toHaveBeenCalledTimes(1);
});

it("uploads to the indexer and returns an absolute URL", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    status: 201,
    json: async () => ({ url: "/api/posts/media/a.jpg", size: 10 }),
  });
  await expect(uploadAvatar("file:///small.jpg")).resolves.toBe(
    "https://indexer.example.com/api/posts/media/a.jpg"
  );
  expect(fetchMock.mock.calls[0]![0]).toBe("https://indexer.example.com/api/posts/media");
});

it("explains upload failures", async () => {
  fetchMock.mockResolvedValueOnce({ ok: false, status: 413 });
  await expect(uploadAvatar("file:///a.jpg")).rejects.toThrow("too large");
  fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
  await expect(uploadAvatar("file:///a.jpg")).rejects.toThrow("could not save");
  fetchMock.mockRejectedValueOnce(new Error("offline"));
  await expect(uploadAvatar("file:///a.jpg")).rejects.toThrow("Check your connection");
});
