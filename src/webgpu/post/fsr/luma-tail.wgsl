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

// Port of ffx_fsr3upscaler_luma_pyramid_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
struct SLANG_ParameterGroup_cbSPD_std140_0
{
    @align(16) mips_0 : u32,
    @align(4) numWorkGroups_0 : u32,
    @align(8) workGroupOffset_0 : vec2<u32>,
    @align(16) renderSize_0 : vec2<u32>,
};

@group(0) @binding(0) var<uniform> cbSPD_0 : SLANG_ParameterGroup_cbSPD_std140_0;
@group(0) @binding(1) var lumaTiles_0 : texture_2d<f32>;

@group(0) @binding(2) var previousFrameInfo_0 : texture_2d<f32>;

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

@group(0) @binding(3) var<uniform> cbFSR3Upscaler_0 : SLANG_ParameterGroup_cbFSR3Upscaler_std140_0;
@group(0) @binding(4) var rw_frame_info_0 : texture_storage_2d<rgba32float, write>;

fn MipCount_0() -> u32
{
    return cbSPD_0.mips_0;
}

fn NumWorkGroups_0() -> u32
{
    return cbSPD_0.numWorkGroups_0;
}

fn WorkGroupOffset_0() -> vec2<u32>
{
    return cbSPD_0.workGroupOffset_0;
}

fn ffxBitfieldExtract_0( src_0 : u32,  off_0 : u32,  bits_0 : u32) -> u32
{
    return (((src_0 >> (off_0))) & ((((u32(1) << (bits_0))) - u32(1))));
}

fn ffxBitfieldInsertMask_0( src_1 : u32,  ins_0 : u32,  bits_1 : u32) -> u32
{
    var mask_0 : u32 = ((u32(1) << (bits_1))) - u32(1);
    return (((ins_0 & (mask_0))) | (((src_1 & ((~mask_0))))));
}

fn ffxRemapForWaveReduction_0( a_0 : u32) -> vec2<u32>
{
    return vec2<u32>(ffxBitfieldInsertMask_0(ffxBitfieldExtract_0(a_0, u32(2), u32(3)), a_0, u32(1)), ffxBitfieldInsertMask_0(ffxBitfieldExtract_0(a_0, u32(3), u32(3)), ffxBitfieldExtract_0(a_0, u32(1), u32(2)), u32(2)));
}

fn RWLoadPyramid_0( iPxPos_0 : vec2<i32>,  index_0 : u32) -> vec2<f32>
{
    var _S1 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(iPxPos_0), u32(0)));
    return (textureLoad((lumaTiles_0), ((_S1)).xy, ((_S1)).z).xy);
}

fn SpdLoad_0( tex_0 : vec2<i32>,  slice_0 : u32) -> vec4<f32>
{
    return vec4<f32>(RWLoadPyramid_0(tex_0, u32(5)), 0.0f, 0.0f);
}

fn SpdReduce4_0( v0_0 : vec4<f32>,  v1_0 : vec4<f32>,  v2_0 : vec4<f32>,  v3_0 : vec4<f32>) -> vec4<f32>
{
    return (v0_0 + v1_0 + v2_0 + v3_0) * vec4<f32>(0.25f);
}

fn SpdReduceLoad4_0( i0_0 : vec2<u32>,  i1_0 : vec2<u32>,  i2_0 : vec2<u32>,  i3_0 : vec2<u32>,  slice_1 : u32) -> vec4<f32>
{
    return SpdReduce4_0(SpdLoad_0(vec2<i32>(i0_0), slice_1), SpdLoad_0(vec2<i32>(i1_0), slice_1), SpdLoad_0(vec2<i32>(i2_0), slice_1), SpdLoad_0(vec2<i32>(i3_0), slice_1));
}

fn SpdReduceLoad4_1( base_0 : vec2<u32>,  slice_2 : u32) -> vec4<f32>
{
    return SpdReduceLoad4_0(base_0, base_0 + vec2<u32>(u32(0), u32(1)), base_0 + vec2<u32>(u32(1), u32(0)), base_0 + vec2<u32>(u32(1), u32(1)), slice_2);
}

fn LoadFrameInfo_0() -> vec4<f32>
{
    const _S2 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(u32(0), u32(0)), u32(0)));
    return (textureLoad((previousFrameInfo_0), ((_S2)).xy, ((_S2)).z));
}

fn DeltaTime_0() -> f32
{
    return cbFSR3Upscaler_0.fDeltaTime_0;
}

fn ffxMax_0( x_0 : f32,  y_0 : f32) -> f32
{
    return max(x_0, y_0);
}

fn ffxPow_0( x_1 : f32,  y_1 : f32) -> f32
{
    return pow(x_1, y_1);
}

fn ComputeAutoExposureFromLavg_0( Lavg_0 : f32) -> f32
{
    return 1.0f / (1.2000000476837158f * ffxPow_0(2.0f, log2(exp(Lavg_0) * 100.0f / 12.5f)));
}

fn StoreFrameInfo_0( fInfo_0 : vec4<f32>)
{
    textureStore((rw_frame_info_0), (vec2<u32>(u32(0), u32(0))), (fInfo_0));
    return;
}

fn SpdStore_0( pix_0 : vec2<i32>,  outValue_0 : vec4<f32>,  index_1 : u32,  slice_3 : u32)
{
    if(index_1 == (MipCount_0() - u32(1)))
    {
        if((all((pix_0 == vec2<i32>(i32(0), i32(0))))))
        {
            var frameInfo_0 : vec4<f32> = LoadFrameInfo_0();
            var fPrevLogLuma_0 : f32 = frameInfo_0[i32(1)];
            var fLogLuma_0 : f32;
            if(((frameInfo_0[i32(1)]) < 10000.0f))
            {
                fLogLuma_0 = ffxMax_0(0.0f, fPrevLogLuma_0 + (outValue_0[i32(0)] - fPrevLogLuma_0) * (1.0f - exp(- DeltaTime_0())));
            }
            else
            {
                fLogLuma_0 = outValue_0[i32(0)];
            }
            frameInfo_0[i32(0)] = ComputeAutoExposureFromLavg_0(fLogLuma_0);
            frameInfo_0[i32(1)] = fLogLuma_0;
            frameInfo_0[i32(2)] = outValue_0[i32(1)];
            StoreFrameInfo_0(frameInfo_0);
        }
    }
    return;
}

var<workgroup> spdIntermediateR_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateG_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateB_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateA_0 : array<array<f32, i32(16)>, i32(16)>;

fn SpdStoreIntermediate_0( x_2 : u32,  y_2 : u32,  value_0 : vec4<f32>)
{
    spdIntermediateR_0[x_2][y_2] = value_0.x;
    spdIntermediateG_0[x_2][y_2] = value_0.y;
    spdIntermediateB_0[x_2][y_2] = value_0.z;
    spdIntermediateA_0[x_2][y_2] = value_0.w;
    return;
}

fn SpdDownsampleMips_6_7_0( x_3 : u32,  y_3 : u32,  mips_1 : u32,  slice_4 : u32)
{
    var _S3 : u32 = x_3 * u32(4);
    var _S4 : i32 = i32(_S3);
    var _S5 : u32 = y_3 * u32(4);
    var _S6 : i32 = i32(_S5);
    var _S7 : u32 = x_3 * u32(2);
    var _S8 : i32 = i32(_S7);
    var _S9 : u32 = y_3 * u32(2);
    var _S10 : i32 = i32(_S9);
    var v0_1 : vec4<f32> = SpdReduceLoad4_1(vec2<u32>(vec2<i32>(_S4, _S6)), slice_4);
    SpdStore_0(vec2<i32>(_S8, _S10), v0_1, u32(6), slice_4);
    var _S11 : i32 = i32(_S3 + u32(2));
    var _S12 : i32 = i32(_S7 + u32(1));
    var v1_1 : vec4<f32> = SpdReduceLoad4_1(vec2<u32>(vec2<i32>(_S11, _S6)), slice_4);
    SpdStore_0(vec2<i32>(_S12, _S10), v1_1, u32(6), slice_4);
    var _S13 : i32 = i32(_S5 + u32(2));
    var _S14 : i32 = i32(_S9 + u32(1));
    var v2_1 : vec4<f32> = SpdReduceLoad4_1(vec2<u32>(vec2<i32>(_S4, _S13)), slice_4);
    SpdStore_0(vec2<i32>(_S8, _S14), v2_1, u32(6), slice_4);
    var v3_1 : vec4<f32> = SpdReduceLoad4_1(vec2<u32>(vec2<i32>(_S11, _S13)), slice_4);
    SpdStore_0(vec2<i32>(_S12, _S14), v3_1, u32(6), slice_4);
    if((mips_1 <= u32(7)))
    {
        return;
    }
    var v_0 : vec4<f32> = SpdReduce4_0(v0_1, v1_1, v2_1, v3_1);
    SpdStore_0(vec2<i32>(i32(x_3), i32(y_3)), v_0, u32(7), slice_4);
    SpdStoreIntermediate_0(x_3, y_3, v_0);
    return;
}

fn ffxSpdWorkgroupShuffleBarrier_0()
{
    workgroupBarrier();
    return;
}

fn SpdLoadIntermediate_0( x_4 : u32,  y_4 : u32) -> vec4<f32>
{
    return vec4<f32>(spdIntermediateR_0[x_4][y_4], spdIntermediateG_0[x_4][y_4], spdIntermediateB_0[x_4][y_4], spdIntermediateA_0[x_4][y_4]);
}

fn SpdReduceIntermediate_0( i0_1 : vec2<u32>,  i1_1 : vec2<u32>,  i2_1 : vec2<u32>,  i3_1 : vec2<u32>) -> vec4<f32>
{
    return SpdReduce4_0(SpdLoadIntermediate_0(i0_1.x, i0_1.y), SpdLoadIntermediate_0(i1_1.x, i1_1.y), SpdLoadIntermediate_0(i2_1.x, i2_1.y), SpdLoadIntermediate_0(i3_1.x, i3_1.y));
}

fn SpdDownsampleMip_2_0( x_5 : u32,  y_5 : u32,  workGroupID_0 : vec2<u32>,  localInvocationIndex_0 : u32,  mip_0 : u32,  slice_5 : u32)
{
    if((localInvocationIndex_0 < u32(64)))
    {
        var _S15 : u32 = x_5 * u32(2);
        var _S16 : u32 = y_5 * u32(2);
        var _S17 : u32 = _S15 + u32(1);
        var _S18 : u32 = _S16 + u32(1);
        var v_1 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S15, _S16), vec2<u32>(_S17, _S16), vec2<u32>(_S15, _S18), vec2<u32>(_S17, _S18));
        SpdStore_0(vec2<i32>(workGroupID_0.xy * vec2<u32>(u32(8))) + vec2<i32>(i32(x_5), i32(y_5)), v_1, mip_0, slice_5);
        SpdStoreIntermediate_0(_S15 + y_5 % u32(2), _S16, v_1);
    }
    return;
}

fn SpdDownsampleMip_3_0( x_6 : u32,  y_6 : u32,  workGroupID_1 : vec2<u32>,  localInvocationIndex_1 : u32,  mip_1 : u32,  slice_6 : u32)
{
    if((localInvocationIndex_1 < u32(16)))
    {
        var _S19 : u32 = x_6 * u32(4);
        var _S20 : u32 = y_6 * u32(4);
        var _S21 : u32 = _S19 + u32(2);
        var _S22 : u32 = _S20 + u32(2);
        var v_2 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S19, _S20), vec2<u32>(_S21, _S20), vec2<u32>(_S19 + u32(1), _S22), vec2<u32>(_S21 + u32(1), _S22));
        SpdStore_0(vec2<i32>(workGroupID_1.xy * vec2<u32>(u32(4))) + vec2<i32>(i32(x_6), i32(y_6)), v_2, mip_1, slice_6);
        SpdStoreIntermediate_0(_S19 + y_6, _S20, v_2);
    }
    return;
}

fn SpdDownsampleMip_4_0( x_7 : u32,  y_7 : u32,  workGroupID_2 : vec2<u32>,  localInvocationIndex_2 : u32,  mip_2 : u32,  slice_7 : u32)
{
    if((localInvocationIndex_2 < u32(4)))
    {
        var _S23 : u32 = x_7 * u32(8);
        var _S24 : u32 = y_7 * u32(2);
        var _S25 : u32 = y_7 * u32(8);
        var _S26 : u32 = _S23 + u32(4);
        var _S27 : u32 = _S25 + u32(4);
        var v_3 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S23 + _S24, _S25), vec2<u32>(_S26 + _S24, _S25), vec2<u32>(_S23 + u32(1) + _S24, _S27), vec2<u32>(_S26 + u32(1) + _S24, _S27));
        SpdStore_0(vec2<i32>(workGroupID_2.xy * vec2<u32>(u32(2))) + vec2<i32>(i32(x_7), i32(y_7)), v_3, mip_2, slice_7);
        SpdStoreIntermediate_0(x_7 + _S24, u32(0), v_3);
    }
    return;
}

fn SpdDownsampleMip_5_0( workGroupID_3 : vec2<u32>,  localInvocationIndex_3 : u32,  mip_3 : u32,  slice_8 : u32)
{
    if((localInvocationIndex_3 < u32(1)))
    {
        SpdStore_0(vec2<i32>(workGroupID_3.xy), SpdReduceIntermediate_0(vec2<u32>(u32(0), u32(0)), vec2<u32>(u32(1), u32(0)), vec2<u32>(u32(2), u32(0)), vec2<u32>(u32(3), u32(0))), mip_3, slice_8);
    }
    return;
}

fn SpdDownsampleNextFour_0( x_8 : u32,  y_8 : u32,  workGroupID_4 : vec2<u32>,  localInvocationIndex_4 : u32,  baseMip_0 : u32,  mips_2 : u32,  slice_9 : u32)
{
    if((mips_2 <= baseMip_0))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_2_0(x_8, y_8, workGroupID_4, localInvocationIndex_4, baseMip_0, slice_9);
    var _S28 : u32 = baseMip_0 + u32(1);
    if((mips_2 <= _S28))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_3_0(x_8, y_8, workGroupID_4, localInvocationIndex_4, _S28, slice_9);
    var _S29 : u32 = baseMip_0 + u32(2);
    if((mips_2 <= _S29))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_4_0(x_8, y_8, workGroupID_4, localInvocationIndex_4, _S29, slice_9);
    var _S30 : u32 = baseMip_0 + u32(3);
    if((mips_2 <= _S30))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_5_0(workGroupID_4, localInvocationIndex_4, _S30, slice_9);
    return;
}

fn SpdDownsample_0( workGroupID_5 : vec2<u32>,  localInvocationIndex_5 : u32,  mips_3 : u32,  numWorkGroups_1 : u32,  slice_10 : u32)
{
    var sub_xy_0 : vec2<u32> = ffxRemapForWaveReduction_0(localInvocationIndex_5 % u32(64));
    var x_9 : u32 = sub_xy_0.x + u32(8) * (((localInvocationIndex_5 >> (u32(6)))) % u32(2));
    var y_9 : u32 = sub_xy_0.y + u32(8) * ((localInvocationIndex_5 >> (u32(7))));
    SpdDownsampleMips_6_7_0(x_9, y_9, mips_3, slice_10);
    SpdDownsampleNextFour_0(x_9, y_9, vec2<u32>(u32(0), u32(0)), localInvocationIndex_5, u32(8), mips_3, slice_10);
    return;
}

fn SpdDownsample_1( workGroupID_6 : vec2<u32>,  localInvocationIndex_6 : u32,  mips_4 : u32,  numWorkGroups_2 : u32,  slice_11 : u32,  workGroupOffset_1 : vec2<u32>)
{
    SpdDownsample_0(workGroupID_6 + workGroupOffset_1, localInvocationIndex_6, mips_4, numWorkGroups_2, slice_11);
    return;
}

fn ComputeAutoExposure_0( WorkGroupId_0 : vec3<u32>,  LocalThreadIndex_0 : u32)
{
    SpdDownsample_1(WorkGroupId_0.xy, LocalThreadIndex_0, MipCount_0(), NumWorkGroups_0(), WorkGroupId_0.z, WorkGroupOffset_0());
    return;
}

@compute
@workgroup_size(256, 1, 1)
fn CS(@builtin(workgroup_id) WorkGroupId_1 : vec3<u32>, @builtin(local_invocation_index) LocalThreadIndex_1 : u32)
{
    ComputeAutoExposure_0(WorkGroupId_1, LocalThreadIndex_1);
    return;
}

