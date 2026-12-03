// This file is part of the FidelityFX SDK.
//
// Copyright (C) 2026 Advanced Micro Devices, Inc.
// 
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files(the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and /or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions :
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

// Port of ffx_fsr3upscaler_prepare_inputs_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
@group(0) @binding(0) var r_input_depth_0 : texture_2d<f32>;

struct SLANG_ParameterGroup_cbFSR3Upscaler_std140_0
{
    @align(16) iRenderSize_0 : vec2<i32>,
    @align(8) iPreviousFrameRenderSize_0 : vec2<i32>,
    @align(16) iUpscaleSize_0 : vec2<i32>,
    @align(8) iPreviousFrameUpscaleSize_0 : vec2<i32>,
    @align(16) iMaxRenderSize_0 : vec2<i32>,
    @align(8) iMaxUpscaleSize_0 : vec2<i32>,
    @align(16) fDeviceToViewDepth_0 : vec4<f32>,
    @align(16) fJitter_0 : vec2<f32>,
    @align(8) fPreviousFrameJitter_0 : vec2<f32>,
    @align(16) fMotionVectorScale_0 : vec2<f32>,
    @align(8) fDownscaleFactor_0 : vec2<f32>,
    @align(16) fMotionVectorJitterCancellation_0 : vec2<f32>,
    @align(8) fTanHalfFOV_0 : f32,
    @align(4) fJitterSequenceLength_0 : f32,
    @align(16) fDeltaTime_0 : f32,
    @align(4) fDeltaPreExposure_0 : f32,
    @align(8) fViewSpaceToMetersFactor_0 : f32,
    @align(4) fFrameIndex_0 : f32,
    @align(16) fVelocityFactor_0 : f32,
    @align(4) fReactivenessScale_0 : f32,
    @align(8) fShadingChangeScale_0 : f32,
    @align(4) fAccumulationAddedPerFrame_0 : f32,
    @align(16) fMinDisocclusionAccumulation_0 : f32,
};

@group(0) @binding(1) var<uniform> cbFSR3Upscaler_0 : SLANG_ParameterGroup_cbFSR3Upscaler_std140_0;
@group(0) @binding(2) var r_input_motion_vectors_0 : texture_2d<f32>;

@group(0) @binding(3) var<storage, read_write> rw_reconstructed_previous_nearest_depth_0 : array<atomic<u32>>;

@group(0) @binding(4) var rw_dilated_motion_vectors_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(5) var rw_dilated_depth_0 : texture_storage_2d<r32float, write>;

@group(0) @binding(6) var rw_farthest_depth_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(7) var r_input_color_jittered_0 : texture_2d<f32>;

@group(0) @binding(8) var rw_current_luma_0 : texture_storage_2d<rgba16float, write>;

fn LoadInputDepth_0( iPxPos_0 : vec2<u32>) -> f32
{
    var _S1 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_0, u32(0)));
    return (textureLoad((r_input_depth_0), ((_S1)).xy, ((_S1)).z).x);
}

fn RenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iRenderSize_0;
}

fn IsOnScreen_0( pos_0 : vec2<i32>,  size_0 : vec2<i32>) -> bool
{
    return (all(((vec2<u32>(pos_0) < vec2<u32>(size_0)))));
}

fn ffxMin_0( x_0 : f32,  y_0 : f32) -> f32
{
    return min(x_0, y_0);
}

struct DepthExtents_0
{
     fNearest_0 : f32,
     fNearestCoord_0 : vec2<i32>,
     fFarthest_0 : f32,
};

fn FindDepthExtents_0( iPxPos_1 : vec2<i32>) -> DepthExtents_0
{
    var extents_0 : DepthExtents_0;
    var _S2 : array<vec2<i32>, i32(9)> = array<vec2<i32>, i32(9)>( vec2<i32>(i32(0), i32(0)), vec2<i32>(i32(1), i32(0)), vec2<i32>(i32(0), i32(1)), vec2<i32>(i32(0), i32(-1)), vec2<i32>(i32(-1), i32(0)), vec2<i32>(i32(-1), i32(1)), vec2<i32>(i32(1), i32(1)), vec2<i32>(i32(-1), i32(-1)), vec2<i32>(i32(1), i32(-1)) );
    var depth_0 : array<f32, i32(9)>;
    var iSampleIndex_0 : i32 = i32(0);
    loop
    {
        if((iSampleIndex_0 < i32(9)))
        {
        }
        else
        {
            break;
        }
        depth_0[iSampleIndex_0] = LoadInputDepth_0(vec2<u32>(iPxPos_1 + _S2[iSampleIndex_0]));
        iSampleIndex_0 = iSampleIndex_0 + i32(1);
    }
    extents_0.fNearestCoord_0 = iPxPos_1;
    extents_0.fNearest_0 = depth_0[i32(0)];
    extents_0.fFarthest_0 = depth_0[i32(0)];
    iSampleIndex_0 = i32(1);
    loop
    {
        if((iSampleIndex_0 < i32(9)))
        {
        }
        else
        {
            break;
        }
        var iPos_0 : vec2<i32> = iPxPos_1 + _S2[iSampleIndex_0];
        if(IsOnScreen_0(iPos_0, RenderSize_0()))
        {
            var fNdDepth_0 : f32 = depth_0[iSampleIndex_0];
            if(((depth_0[iSampleIndex_0]) > (extents_0.fNearest_0)))
            {
                extents_0.fFarthest_0 = ffxMin_0(extents_0.fFarthest_0, fNdDepth_0);
                extents_0.fNearestCoord_0 = iPos_0;
                extents_0.fNearest_0 = fNdDepth_0;
            }
        }
        iSampleIndex_0 = iSampleIndex_0 + i32(1);
    }
    return extents_0;
}

fn MotionVectorScale_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fMotionVectorScale_0;
}

fn LoadInputMotionVector_0( iPxDilatedMotionVectorPos_0 : vec2<u32>) -> vec2<f32>
{
    var _S3 : vec3<i32> = vec3<i32>(vec3<u32>(iPxDilatedMotionVectorPos_0, u32(0)));
    return (textureLoad((r_input_motion_vectors_0), ((_S3)).xy, ((_S3)).z)).xy * MotionVectorScale_0();
}

fn DilateMotionVector_0( iPxPos_2 : vec2<i32>,  depthExtents_0 : DepthExtents_0) -> vec2<f32>
{
    return LoadInputMotionVector_0(vec2<u32>(depthExtents_0.fNearestCoord_0));
}

fn DeviceToViewSpaceTransformFactors_0() -> vec4<f32>
{
    return cbFSR3Upscaler_0.fDeviceToViewDepth_0;
}

fn GetViewSpaceDepth_0( fDeviceDepth_0 : f32) -> f32
{
    var fDeviceToViewDepth_1 : vec4<f32> = DeviceToViewSpaceTransformFactors_0();
    return fDeviceToViewDepth_1[i32(1)] / (fDeviceDepth_0 - fDeviceToViewDepth_1[i32(0)]);
}

fn ViewSpaceToMetersFactor_0() -> f32
{
    return cbFSR3Upscaler_0.fViewSpaceToMetersFactor_0;
}

fn GetViewSpaceDepthInMeters_0( fDeviceDepth_1 : f32) -> f32
{
    return GetViewSpaceDepth_0(fDeviceDepth_1) * ViewSpaceToMetersFactor_0();
}

fn ffxSaturate_0( x_1 : f32) -> f32
{
    return saturate(x_1);
}

fn ffxLerp_0( x_2 : f32,  y_1 : f32,  t_0 : f32) -> f32
{
    return mix(x_2, y_1, t_0);
}

fn ReconstructedDepthMvPxThreshold_0( fNearestDepthInMeters_0 : f32) -> f32
{
    return ffxLerp_0(0.25f, 0.75f, ffxSaturate_0(fNearestDepthInMeters_0 / 100.0f));
}

fn Get4KVelocity_0( fMotionVector_0 : vec2<f32>) -> f32
{
    return length(fMotionVector_0 * vec2<f32>(3840.0f, 2160.0f));
}

fn ffxFract_0( x_3 : vec2<f32>) -> vec2<f32>
{
    return x_3 - floor(x_3);
}

struct BilinearSamplingData_0
{
     iOffsets_0 : array<vec2<i32>, i32(4)>,
     fWeights_0 : array<f32, i32(4)>,
     iBasePos_0 : vec2<i32>,
};

fn GetBilinearSamplingData_0( fUv_0 : vec2<f32>,  iSize_0 : vec2<i32>) -> BilinearSamplingData_0
{
    var fPxSample_0 : vec2<f32> = fUv_0 * vec2<f32>(iSize_0) - vec2<f32>(0.5f, 0.5f);
    var data_0 : BilinearSamplingData_0;
    data_0.iBasePos_0 = vec2<i32>(floor(fPxSample_0));
    var fPxFrac_0 : vec2<f32> = ffxFract_0(fPxSample_0);
    data_0.iOffsets_0[i32(0)] = vec2<i32>(i32(0), i32(0));
    data_0.iOffsets_0[i32(1)] = vec2<i32>(i32(1), i32(0));
    data_0.iOffsets_0[i32(2)] = vec2<i32>(i32(0), i32(1));
    data_0.iOffsets_0[i32(3)] = vec2<i32>(i32(1), i32(1));
    var _S4 : f32 = fPxFrac_0.x;
    var _S5 : f32 = 1.0f - _S4;
    var _S6 : f32 = fPxFrac_0.y;
    var _S7 : f32 = 1.0f - _S6;
    data_0.fWeights_0[i32(0)] = _S5 * _S7;
    data_0.fWeights_0[i32(1)] = _S4 * _S7;
    data_0.fWeights_0[i32(2)] = _S5 * _S6;
    data_0.fWeights_0[i32(3)] = _S4 * _S6;
    return data_0;
}

fn StoreReconstructedDepth_0( iPxSample_0 : vec2<u32>,  fDepth_0 : f32)
{
    var _S8 : vec2<i32> = RenderSize_0();
    if((any(((iPxSample_0 >= vec2<u32>(_S8))))))
    {
        return;
    }
    atomicMax(&rw_reconstructed_previous_nearest_depth_0[iPxSample_0.y * u32(_S8.x) + iPxSample_0.x], (bitcast<u32>((fDepth_0))));
    return;
}

fn ReconstructPrevDepth_0( iPxPos_3 : vec2<i32>,  fDepth_1 : f32,  fMotionVector_1 : vec2<f32>)
{
    var _S9 : vec2<i32> = RenderSize_0();
    var _S10 : BilinearSamplingData_0 = GetBilinearSamplingData_0((vec2<f32>(iPxPos_3) + vec2<f32>(0.5f)) / vec2<f32>(_S9) + fMotionVector_1 * vec2<f32>(f32(((Get4KVelocity_0(fMotionVector_1)) > (ReconstructedDepthMvPxThreshold_0(ffxMin_0(GetViewSpaceDepthInMeters_0(fDepth_1), 65504.0f)))))), _S9);
    var iSampleIndex_1 : i32 = i32(0);
    loop
    {
        if((iSampleIndex_1 < i32(4)))
        {
        }
        else
        {
            break;
        }
        var _S11 : i32 = iSampleIndex_1;
        if(((_S10.fWeights_0[iSampleIndex_1]) > 0.00060999998822808266f))
        {
            var iStorePos_0 : vec2<i32> = _S10.iBasePos_0 + _S10.iOffsets_0[_S11];
            if(IsOnScreen_0(iStorePos_0, _S9))
            {
                StoreReconstructedDepth_0(vec2<u32>(iStorePos_0), fDepth_1);
            }
        }
        iSampleIndex_1 = iSampleIndex_1 + i32(1);
    }
    return;
}

fn StoreDilatedMotionVector_0( iPxPos_4 : vec2<u32>,  fMotionVector_2 : vec2<f32>)
{
    textureStore((rw_dilated_motion_vectors_0), (iPxPos_4), vec4<f32>((fMotionVector_2), 0, 1));
    return;
}

fn StoreDilatedDepth_0( iPxPos_5 : vec2<u32>,  fDepth_2 : f32)
{
    textureStore((rw_dilated_depth_0), (iPxPos_5), vec4<f32>((fDepth_2), 0, 0, 1));
    return;
}

fn StoreFarthestDepth_0( iPxPos_6 : vec2<u32>,  fDepth_3 : f32)
{
    textureStore((rw_farthest_depth_0), (iPxPos_6), vec4<f32>((fDepth_3), 0, 0, 1));
    return;
}

fn LoadInputColor_0( iPxPos_7 : vec2<u32>) -> vec3<f32>
{
    var _S12 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_7, u32(0)));
    return (textureLoad((r_input_color_jittered_0), ((_S12)).xy, ((_S12)).z)).xyz;
}

fn ffxMax_0( x_4 : vec3<f32>,  y_2 : vec3<f32>) -> vec3<f32>
{
    return max(x_4, y_2);
}

fn RGBToLuma_0( fLinearRgb_0 : vec3<f32>) -> f32
{
    return dot(fLinearRgb_0, vec3<f32>(0.2125999927520752f, 0.71520000696182251f, 0.072200000286102295f));
}

fn GetCurrentFrameLuma_0( iPxPos_8 : vec2<i32>) -> f32
{
    return RGBToLuma_0(ffxMax_0(vec3<f32>(0.0f, 0.0f, 0.0f), LoadInputColor_0(vec2<u32>(iPxPos_8))));
}

fn StoreCurrentLuma_0( iPxPos_9 : vec2<u32>,  fLuma_0 : f32)
{
    textureStore((rw_current_luma_0), (iPxPos_9), vec4<f32>((fLuma_0), 0, 0, 1));
    return;
}

fn PrepareInputs_0( iPxPos_10 : vec2<i32>)
{
    var depthExtents_1 : DepthExtents_0 = FindDepthExtents_0(iPxPos_10);
    var fDilatedMotionVector_0 : vec2<f32> = DilateMotionVector_0(iPxPos_10, depthExtents_1);
    ReconstructPrevDepth_0(iPxPos_10, depthExtents_1.fNearest_0, fDilatedMotionVector_0);
    var _S13 : vec2<u32> = vec2<u32>(iPxPos_10);
    StoreDilatedMotionVector_0(_S13, fDilatedMotionVector_0);
    StoreDilatedDepth_0(_S13, depthExtents_1.fNearest_0);
    StoreFarthestDepth_0(_S13, ffxMin_0(GetViewSpaceDepthInMeters_0(depthExtents_1.fFarthest_0), 65504.0f));
    StoreCurrentLuma_0(_S13, GetCurrentFrameLuma_0(iPxPos_10));
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn CS(@builtin(global_invocation_id) iDispatchThreadId_0 : vec3<u32>)
{
    PrepareInputs_0(vec2<i32>(iDispatchThreadId_0.xy));
    return;
}

