// Optional intermediate resource readback for the signed provider. Keep debug
// interfaces and allocation callbacks out of ordinary reference comparisons.
#include <filesystem>
#include <map>
#include <d3d12sdklayers.h>

struct StageCapture {
    static inline ID3D12Device* device;
    static inline std::map<ID3D12Resource*, D3D12_RESOURCE_STATES> resources;
    static ffxReturnCode_t alloc(uint32_t, D3D12_RESOURCE_STATES state,
        const D3D12_HEAP_PROPERTIES* heap, const D3D12_RESOURCE_DESC* desc,
        const FfxApiResourceDescription*, const D3D12_CLEAR_VALUE* clear, ID3D12Resource** out) {
        const HRESULT hr = device->CreateCommittedResource(heap, D3D12_HEAP_FLAG_NONE, desc, state, clear, IID_PPV_ARGS(out));
        if (FAILED(hr)) return FFX_API_RETURN_ERROR_MEMORY;
        if (desc->Dimension == D3D12_RESOURCE_DIMENSION_TEXTURE2D) resources[*out] = state;
        return FFX_API_RETURN_OK;
    }
    static ffxReturnCode_t release(uint32_t, ID3D12Resource* resource) {
        resources.erase(resource);
        resource->Release();
        return FFX_API_RETURN_OK;
    }
    static void save(Device& g, const std::filesystem::path& directory, unsigned frame) {
        ComPtr<ID3D12DebugCommandList> debug;
        check(g.list.As(&debug));
        for (auto [resource, initial] : resources) {
            wchar_t name[256]{};
            UINT size = sizeof(name)-sizeof(wchar_t);
            if (FAILED(resource->GetPrivateData(WKPDID_D3DDebugObjectNameW, &size, name))) continue;
            const auto desc = resource->GetDesc();
            if ((desc.Flags & D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS) == 0) continue;
            D3D12_RESOURCE_STATES state = initial;
            // AssertResourceState verifies that *all requested bits* are set.
            // Test concrete states for the compute-only resources we read.
            for (auto candidate : {D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
                 D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_COPY_DEST}) {
                if (debug->AssertResourceState(resource, 0, candidate)) { state = candidate; break; }
            }
            D3D12_PLACED_SUBRESOURCE_FOOTPRINT layout{};
            UINT rows; UINT64 bytes, total;
            device->GetCopyableFootprints(&desc, 0, 1, 0, &layout, &rows, &bytes, &total);
            D3D12_RESOURCE_DESC bd{};
            bd.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER; bd.Width = total; bd.Height = 1;
            bd.DepthOrArraySize = bd.MipLevels = bd.SampleDesc.Count = 1; bd.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
            auto buffer = g.allocate(D3D12_HEAP_TYPE_READBACK, bd, D3D12_RESOURCE_STATE_COPY_DEST);
            D3D12_TEXTURE_COPY_LOCATION dst{}, src{};
            dst.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT; dst.pResource = buffer.Get(); dst.PlacedFootprint = layout;
            src.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX; src.pResource = resource;
            D3D12_RESOURCE_BARRIER b{};
            b.Transition = {resource, 0, state, D3D12_RESOURCE_STATE_COPY_SOURCE};
            g.list->ResourceBarrier(1,&b);
            g.list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
            std::swap(b.Transition.StateBefore,b.Transition.StateAfter);
            g.list->ResourceBarrier(1,&b);
            g.submit();
            auto file = directory / (std::wstring(name) + L"-" + std::to_wstring(frame) + L".bin");
            std::ofstream out(file,std::ios::binary);
            uint32_t header[] = {static_cast<uint32_t>(desc.Width), desc.Height, static_cast<uint32_t>(desc.Format), static_cast<uint32_t>(bytes)};
            out.write(reinterpret_cast<char*>(header), sizeof(header));
            char* data;
            check(buffer->Map(0,nullptr,reinterpret_cast<void**>(&data)));
            for (UINT y=0;y<rows;y++) out.write(data + y*layout.Footprint.RowPitch,bytes);
            buffer->Unmap(0,nullptr);
        }
    }
};
