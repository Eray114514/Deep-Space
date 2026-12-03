// Independent offline oracle. Compile against the pinned SDK (see the report).
// Arguments: signed upscaler DLL, synthetic fixture file, output RGBA16F file.
#define NOMINMAX
#define _WINDOWS
#include <windows.h>
#include <d3d12.h>
#include <dxgi1_6.h>
#include <wrl/client.h>
#include <array>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <stdexcept>
#include <string>
#include <vector>
#include "api/include/ffx_api_loader.h"
#include "upscalers/include/ffx_upscale.h"
#include "api/include/dx12/ffx_api_dx12.h"

using Microsoft::WRL::ComPtr;
static void check(HRESULT hr) { if (FAILED(hr)) throw std::runtime_error("D3D12 HRESULT " + std::to_string(hr)); }
static void ffxCheck(uint32_t rc) { if (rc) throw std::runtime_error("FFX error " + std::to_string(rc)); }

struct Device {
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    ComPtr<ID3D12CommandAllocator> allocator;
    ComPtr<ID3D12GraphicsCommandList> list;
    ComPtr<ID3D12Fence> fence;
    uint64_t serial = 0;
    HANDLE event = CreateEvent(nullptr, FALSE, FALSE, nullptr);

    Device() {
        ComPtr<IDXGIFactory6> factory;
        ComPtr<IDXGIAdapter1> adapter;
        check(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)));
        check(factory->EnumAdapterByGpuPreference(0, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, IID_PPV_ARGS(&adapter)));
        check(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&device)));
        D3D12_COMMAND_QUEUE_DESC desc{};
        check(device->CreateCommandQueue(&desc, IID_PPV_ARGS(&queue)));
        check(device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocator)));
        check(device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocator.Get(), nullptr, IID_PPV_ARGS(&list)));
        check(device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));
    }
    ~Device() { CloseHandle(event); }
    void submit() {
        check(list->Close());
        ID3D12CommandList* cmds[] = {list.Get()};
        queue->ExecuteCommandLists(1, cmds);
        check(queue->Signal(fence.Get(), ++serial));
        check(fence->SetEventOnCompletion(serial, event));
        if (WaitForSingleObject(event, 60000) != WAIT_OBJECT_0) throw std::runtime_error("GPU fence timeout");
        check(device->GetDeviceRemovedReason());
        check(allocator->Reset());
        check(list->Reset(allocator.Get(), nullptr));
    }
    ComPtr<ID3D12Resource> allocate(D3D12_HEAP_TYPE type, D3D12_RESOURCE_DESC desc, D3D12_RESOURCE_STATES state) {
        D3D12_HEAP_PROPERTIES heap{};
        heap.Type = type;
        heap.CreationNodeMask = heap.VisibleNodeMask = 1;
        ComPtr<ID3D12Resource> resource;
        check(device->CreateCommittedResource(&heap, D3D12_HEAP_FLAG_NONE, &desc, state, nullptr, IID_PPV_ARGS(&resource)));
        return resource;
    }
    void transition(ID3D12Resource* tex, D3D12_RESOURCE_STATES before, D3D12_RESOURCE_STATES after) {
        D3D12_RESOURCE_BARRIER b{};
        b.Transition = {tex, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, before, after};
        list->ResourceBarrier(1, &b);
    }
};

struct Image {
    ComPtr<ID3D12Resource> texture, staging;
    D3D12_TEXTURE_COPY_LOCATION placed{}, sub{};
    uint32_t rows, bytes;
    Image(Device& g, uint32_t w, uint32_t h, DXGI_FORMAT format, bool output = false) {
        D3D12_RESOURCE_DESC td{};
        td.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D; td.Width = w; td.Height = h;
        td.DepthOrArraySize = td.MipLevels = td.SampleDesc.Count = 1; td.Format = format;
        if (output) td.Flags = D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
        texture = g.allocate(D3D12_HEAP_TYPE_DEFAULT, td,
            output ? D3D12_RESOURCE_STATE_UNORDERED_ACCESS : D3D12_RESOURCE_STATE_COPY_DEST);
        uint64_t rowBytes, total;
        g.device->GetCopyableFootprints(&td, 0, 1, 0, &placed.PlacedFootprint, &rows, &rowBytes, &total);
        bytes = static_cast<uint32_t>(rowBytes);
        D3D12_RESOURCE_DESC bd{};
        bd.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER; bd.Width = total; bd.Height = 1;
        bd.DepthOrArraySize = bd.MipLevels = bd.SampleDesc.Count = 1; bd.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        staging = g.allocate(output ? D3D12_HEAP_TYPE_READBACK : D3D12_HEAP_TYPE_UPLOAD, bd,
            output ? D3D12_RESOURCE_STATE_COPY_DEST : D3D12_RESOURCE_STATE_GENERIC_READ);
        placed.pResource = staging.Get(); placed.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
        sub.pResource = texture.Get(); sub.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    }
    void upload(Device& g, std::istream& input) {
        char* dst;
        check(staging->Map(0, nullptr, reinterpret_cast<void**>(&dst)));
        for (uint32_t y = 0; y < rows; ++y) input.read(dst + y * placed.PlacedFootprint.Footprint.RowPitch, bytes);
        staging->Unmap(0, nullptr);
        g.list->CopyTextureRegion(&sub, 0, 0, 0, &placed, nullptr);
        g.transition(texture.Get(), D3D12_RESOURCE_STATE_COPY_DEST, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    }
    void save(std::ostream& out) {
        char* src;
        check(staging->Map(0, nullptr, reinterpret_cast<void**>(&src)));
        for (uint32_t y = 0; y < rows; ++y) out.write(src + y * placed.PlacedFootprint.Footprint.RowPitch, bytes);
        staging->Unmap(0, nullptr);
    }
};

#include "native-stage-capture.h"

int main(int argc, char** argv) try {
    if (argc != 4 && argc != 5) throw std::runtime_error("Expected DLL, fixture, output");
    std::ifstream input(argv[2], std::ios::binary);
    std::ofstream out(argv[3], std::ios::binary);
    input.exceptions(std::ios::badbit | std::ios::failbit);
    out.exceptions(std::ios::badbit | std::ios::failbit);
    uint32_t head[5];
    input.read(reinterpret_cast<char*>(head), sizeof(head));
    const auto [w, h, dw, dh, frames] = head;
    const bool capture = argc == 5;
    if (capture) {
        ComPtr<ID3D12Debug> debug;
        check(D3D12GetDebugInterface(IID_PPV_ARGS(&debug)));
        debug->EnableDebugLayer();
        std::filesystem::create_directories(argv[4]);
    }
    Device g;
    HMODULE dll = LoadLibraryA(argv[1]);
    if (!dll) throw std::runtime_error("LoadLibrary failed " + std::to_string(GetLastError()));
    ffxFunctions api{};
    ffxLoadFunctions(&api, dll);
    if (!api.Query || !api.Dispatch || !api.CreateContext) throw std::runtime_error("Missing FFX exports");
    uint64_t count = 0;
    ffxQueryDescGetVersions versions{{FFX_API_QUERY_DESC_TYPE_GET_VERSIONS}, FFX_API_CREATE_CONTEXT_DESC_TYPE_UPSCALE, g.device.Get(), &count};
    ffxCheck(api.Query(nullptr, &versions.header));
    std::vector<uint64_t> ids(count);
    std::vector<const char*> names(count);
    versions.versionIds = ids.data(); versions.versionNames = names.data();
    ffxCheck(api.Query(nullptr, &versions.header));
    uint64_t id = 0;
    for (size_t i = 0; i < count; ++i) if (strstr(names[i], "3.1.5")) id = ids[i];
    if (!id) throw std::runtime_error("No 3.1.5 provider");
    ffxCreateBackendDX12Desc backend{{FFX_API_CREATE_CONTEXT_DESC_TYPE_BACKEND_DX12}, g.device.Get()};
    ffxCreateBackendDX12AllocationCallbacksDesc callbacks{{FFX_API_CREATE_CONTEXT_DESC_TYPE_BACKEND_DX12_ALLOCATION_CALLBACKS}};
    if (capture) {
        StageCapture::device = g.device.Get();
        callbacks.pfnFfxResourceAllocator = StageCapture::alloc;
        callbacks.pfnFfxResourceDeallocator = StageCapture::release;
        backend.header.pNext = &callbacks.header;
    }
    ffxCreateContextDescUpscaleVersion apiVersion{{FFX_API_CREATE_CONTEXT_DESC_TYPE_UPSCALE_VERSION, &backend.header}, FFX_UPSCALER_VERSION};
    ffxOverrideVersion version{{FFX_API_DESC_TYPE_OVERRIDE_VERSION, &apiVersion.header}, id};
    ffxCreateContextDescUpscale create{{FFX_API_CREATE_CONTEXT_DESC_TYPE_UPSCALE, &version.header},
        FFX_UPSCALE_ENABLE_AUTO_EXPOSURE | FFX_UPSCALE_ENABLE_DEPTH_INVERTED | FFX_UPSCALE_ENABLE_HIGH_DYNAMIC_RANGE, {w,h}, {dw,dh}};
    ffxContext ctx{};
    ffxCheck(api.CreateContext(&ctx, &create.header, nullptr));
    ffxQueryGetProviderVersion provider{{FFX_API_QUERY_DESC_TYPE_GET_PROVIDER_VERSION}};
    ffxCheck(api.Query(&ctx, &provider.header));
    printf("AMD provider %s\n", provider.versionName);
    Image color(g,w,h,DXGI_FORMAT_R32G32B32A32_FLOAT), depth(g,w,h,DXGI_FORMAT_R32_FLOAT);
    Image motion(g,w,h,DXGI_FORMAT_R32G32_FLOAT), mask(g,w,h,DXGI_FORMAT_R8_UNORM);
    Image output(g,dw,dh,DXGI_FORMAT_R16G16B16A16_FLOAT,true);
    for (uint32_t f = 0; f < frames; ++f) {
        float meta[4];
        input.read(reinterpret_cast<char*>(meta), sizeof(meta));
        for (Image* im : {&color,&depth,&motion,&mask}) im->upload(g,input);
        ffxDispatchDescUpscale p{{FFX_API_DISPATCH_DESC_TYPE_UPSCALE}};
        p.commandList = g.list.Get();
        p.color = ffxApiGetResourceDX12(color.texture.Get()); p.depth = ffxApiGetResourceDX12(depth.texture.Get());
        p.motionVectors = ffxApiGetResourceDX12(motion.texture.Get());
        p.reactive = p.transparencyAndComposition = ffxApiGetResourceDX12(mask.texture.Get());
        p.output = ffxApiGetResourceDX12(output.texture.Get(), FFX_API_RESOURCE_STATE_UNORDERED_ACCESS);
        p.jitterOffset = {meta[0],meta[1]}; p.motionVectorScale = {float(w),float(h)};
        p.renderSize = {w,h}; p.upscaleSize = {dw,dh}; p.enableSharpening = true; p.sharpness = .55f;
        p.frameTimeDelta = 1000.f/60; p.preExposure = 1; p.reset = meta[2] != 0;
        p.cameraNear = .1f; p.cameraFar = 1000; p.cameraFovAngleVertical = 1.05f; p.viewSpaceToMetersFactor = 1;
        ffxCheck(api.Dispatch(&ctx,&p.header));
        for (Image* im : {&color,&depth,&motion,&mask})
            g.transition(im->texture.Get(),D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_COPY_DEST);
        if (meta[3]) {
            g.transition(output.texture.Get(),D3D12_RESOURCE_STATE_UNORDERED_ACCESS,D3D12_RESOURCE_STATE_COPY_SOURCE);
            g.list->CopyTextureRegion(&output.placed,0,0,0,&output.sub,nullptr);
            g.transition(output.texture.Get(),D3D12_RESOURCE_STATE_COPY_SOURCE,D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        }
        g.submit();
        if (meta[3]) output.save(out);
        if (capture && f >= 14) StageCapture::save(g, argv[4], f);
    }
    ffxCheck(api.DestroyContext(&ctx,nullptr));
    return 0;
} catch (const std::exception& e) { fprintf(stderr, "%s\n", e.what()); return 1; }

